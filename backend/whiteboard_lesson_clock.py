"""Elapsed shared-presence time; readings never advance beyond the last lease."""


def snapshot(row, now):
    seconds=float(row.get('lesson_elapsed') or 0)
    checkpoint=row.get('lesson_checkpoint');until=row.get('lesson_active_until')
    if checkpoint is not None and until is not None:
        seconds+=max(0,min(now,float(until))-float(checkpoint))
    return {'seconds':round(max(0,seconds),3),'remaining':round(max(0,float(until)-now),3) if until is not None else 0,'at':now}
