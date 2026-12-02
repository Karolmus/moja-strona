"""Bounded, ephemeral collaboration frames for the single-worker app server."""

import copy
import threading
import time

from whiteboard_storage import BoardError, checked_key, number, COLOR, validate_object

TTL = 12
MAX_CLIENTS = 12
MAX_ROOMS = 128
MAX_PREVIEW_POINTS = 512
SUMMON_TTL = 5
_rooms = {}
_lock = threading.Lock()
TOOLS = {"pen", "hand", "select", "eraser", "erase", "line", "arrow", "rect", "circle", "ellipse", "text", "laser"}


def forget(board_id):
    with _lock:_rooms.pop(board_id,None)


def checked_frame(data, board_id, teacher):
    if not isinstance(data, dict):
        raise BoardError("Nieprawidłowy podgląd tablicy.")
    client = checked_key(data.get("client_id"))
    sequence = data.get("sequence")
    if isinstance(sequence, bool) or not isinstance(sequence, int) or not 0 <= sequence <= 1_000_000_000:
        raise BoardError("Nieprawidłowa kolejność podglądu.")
    pointer = data.get("pointer")
    if pointer is not None:
        if not isinstance(pointer, dict) or pointer.get("tool") not in TOOLS | {"diagram"}:
            raise BoardError("Nieprawidłowy kursor.")
        color = pointer.get("color")
        if not isinstance(color, str) or not COLOR.fullmatch(color):
            raise BoardError("Nieprawidłowy kolor kursora.")
        pointer = {"x": number(pointer.get("x")), "y": number(pointer.get("y")),
                   "tool": pointer["tool"], "color": color, "drawing": pointer.get("drawing") is True}
    draft = data.get("draft")
    if draft is not None:
        if not isinstance(draft, dict) or not isinstance(draft.get("object"), dict):
            raise BoardError("Nieprawidłowy szkic.")
        value = draft["object"]
        if value.get("type") not in {"pen", "erase", "line", "arrow", "rect", "ellipse", "diagram"}:
            raise BoardError("Nieprawidłowy szkic.")
        if not isinstance(value.get("points", []),list) or len(value.get("points", [])) > MAX_PREVIEW_POINTS * 2:
            raise BoardError("Podgląd kreski jest zbyt długi.")
        draft = {"id": checked_key(draft.get("id")), "object": validate_object(value, board_id),
                 "complete": draft.get("complete") is True}
    text=data.get('text')
    if text is not None:
        if not teacher:raise BoardError('Tylko nauczyciel może udostępniać wpisywany tekst.',403)
        if not isinstance(text,dict) or not isinstance(text.get('object'),dict):raise BoardError('Nieprawidłowy podgląd tekstu.')
        value=text['object'];raw=value.get('text');base=text.get('base_version',0);source=text.get('source_id')
        if value.get('type')!='text' or not isinstance(raw,str) or len(raw)>2000 or type(base) is not int or not 0<=base<=1_000_000_000:
            raise BoardError('Nieprawidłowy podgląd tekstu.')
        if (source is None)!=(base==0):raise BoardError('Nieprawidłowa wersja podglądu tekstu.')
        # Empty drafts are valid while deleting; durable text objects must remain nonempty.
        value=validate_object({**value,'text':raw if raw.strip() else '.'},board_id);value['text']=raw
        text={'id':checked_key(text.get('id')),'source_id':checked_key(source) if source is not None else None,'base_version':base,'object':value}
    view = data.get("view")
    if view is not None:
        if not teacher or not isinstance(view, dict):
            raise BoardError("Tylko nauczyciel może przekazywać widok.", 403)
        view = {"x": number(view.get("x")), "y": number(view.get("y")),
                "width": number(view.get("width"), 1, 100000), "height": number(view.get("height"), 1, 100000)}
    cancelled = data.get("cancelled")
    if cancelled is not None:
        cancelled = checked_key(cancelled)
    summon=data.get('summon')
    if summon is not None:
        if not teacher:raise BoardError('Tylko nauczyciel może przywołać ucznia.',403)
        if not isinstance(summon,dict):raise BoardError('Nieprawidłowe przywołanie.')
        targets,revision=summon.get('targets'),summon.get('revision',0)
        if not isinstance(targets,list) or not 1<=len(targets)<=MAX_CLIENTS or type(revision) is not int or not 0<=revision<=1_000_000_000:
            raise BoardError('Nieprawidłowe przywołanie.')
        summon={'id':checked_key(summon.get('id')),'x':number(summon.get('x')),'y':number(summon.get('y')),
                'targets':list(dict.fromkeys(checked_key(target) for target in targets)),'revision':revision}
    laser=data.get('laser')
    if laser is not None:
        if not isinstance(laser,dict):raise BoardError('Nieprawidłowy laser.')
        points,ages=laser.get('points'),laser.get('ages')
        if not isinstance(points,list) or not isinstance(ages,list) or not 2<=len(points)<=192 or len(points)%2 or len(ages)!=len(points)//2:
            raise BoardError('Nieprawidłowy ślad lasera.')
        if type(laser.get('sequence')) is not int or not 0<=laser['sequence']<=1_000_000_000:raise BoardError('Nieprawidłowy laser.')
        laser={'id':checked_key(laser.get('id')),'sequence':laser['sequence'],'points':[number(value) for value in points],'ages':[number(age,0,1000) for age in ages]}
    return client, {"sequence": sequence, "pointer": pointer, "draft": draft, "view": view, "cancelled": cancelled,'laser':laser,'summon':summon,'text':text}


def exchange(board_id, user, data):
    client, frame = checked_frame(data, board_id, user["role"] in {"admin", "teacher"})
    now = time.monotonic()
    with _lock:
        for key in list(_rooms):
            room = _rooms[key]
            for peer in list(room):
                if now - room[peer]["seen"] > TTL:
                    del room[peer]
            if not room:
                del _rooms[key]
        if board_id not in _rooms:
            if len(_rooms) >= MAX_ROOMS:
                raise BoardError("Zbyt wiele otwartych tablic. Spróbuj ponownie.", 429)
            _rooms[board_id] = {}
        room = _rooms[board_id]
        previous = room.get(client)
        if previous and previous["user_id"] != user["id"]:
            raise BoardError("Nieprawidłowa sesja podglądu.", 403)
        if not previous and len(room) >= MAX_CLIENTS:
            raise BoardError("Zbyt wiele osób na jednej tablicy.", 429)
        if not previous or frame["sequence"] > previous["sequence"]:
            changed_laser=not previous or frame['laser']!=previous.get('laser')
            changed_summon=not previous or (frame['summon'] or {}).get('id')!=(previous.get('summon') or {}).get('id')
            room[client] = {**frame, "seen": now,
                            'laser_at':now if changed_laser else previous.get('laser_at',now),
                            'summon_at':now if changed_summon else previous.get('summon_at',now),
                            "updated": now if not previous or frame["sequence"]>previous["sequence"] else previous["updated"],
                            "user_id": user["id"], "name": user["display_name"], "role": user["role"]}
        else:
            previous["seen"] = now
        frames=[]
        for key,peer in room.items():
            if key==client:continue
            result={'client_id':key,**{field:value for field,value in copy.deepcopy(peer).items() if field not in {'seen','laser_at','summon_at'}}}
            if result.get('summon'):
                age=round((now-peer['summon_at'])*1000)
                if age>=SUMMON_TTL*1000:result['summon']=None
                else:result['summon_age']=max(0,age)
            if result.get('laser'):
                age=round((now-peer['laser_at'])*1000)
                if age>=1000:result['laser']=None
                else:result['laser_age']=max(0,age)
            frames.append(result)
        return frames
