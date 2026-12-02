"""Measure synthetic lesson storage without accessing any existing database."""

import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
from time import perf_counter
import zlib

ROOT = Path(__file__).resolve().parents[2]
LIMIT = 5_000_000
SCENARIOS = [
    {"lines": 100, "strokesPerLine": 30, "samples": 48},
    {"lines": 200, "strokesPerLine": 30, "samples": 48},
    {"lines": 200, "strokesPerLine": 50, "samples": 96},
]

GENERATOR = r"""
import {pathToFileURL} from 'node:url';
const {inkObject}=await import(pathToFileURL(process.argv[1]));
const config=JSON.parse(process.argv[2]);
let seed=23493;
const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
const strokes=[];
for(let line=0;line<config.lines;line++){
    for(let stroke=0;stroke<config.strokesPerLine;stroke++){
        const width=5+random()*14,height=8+random()*18,phase=random()*Math.PI;
        const kind=Math.floor(random()*4);
        const points=Array.from({length:config.samples},(_,i)=>{
            const t=i/(config.samples-1);
            let x,y;
            if(kind===0){x=width*t;y=height*t;}
            else if(kind===1){x=width*Math.sin(t*Math.PI*1.7+phase);y=height*t;}
            else if(kind===2){x=width*Math.cos(t*Math.PI*1.9);y=height*Math.sin(t*Math.PI*1.9);}
            else{x=width*t;y=height*(t-.5)*(t-.5);}
            return [x+(random()-.5)*.2,y+(random()-.5)*.2,.2+.6*Math.sin(t*Math.PI)+random()*.08];
        });
        strokes.push(inkObject(points,{x:stroke*16+(random()-.5)*3,y:line*42+(random()-.5)*3},
            line%9===0?'#2563eb':'#202631',2,true));
    }
}
process.stdout.write(JSON.stringify(strokes));
"""


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def main():
    with tempfile.TemporaryDirectory(prefix="ds-whiteboard-storage-") as directory:
        # Clear production connection settings before importing application storage.
        os.environ.pop("DATABASE_URL", None)
        os.environ["DATABASE_PATH"] = str(Path(directory) / "unused.sqlite3")
        sys.path.insert(0, str(ROOT / "backend"))
        import whiteboard_storage as storage
        from whiteboard_codec import encode_block, decode_block

        tasks = json.loads(next((ROOT / "zadania/kurs/mp/lekcja_9").glob("*.json")).read_text())
        tasks = [task for task in tasks if (task.get("coursePart") or task.get("section") or "zadania") == "zadania"][:20]
        assert len(tasks) == 20
        sources = sorted({f"mp/lekcja_9/{filename}" for task in tasks
                          for filename in [task.get("contextFile"), task.get("file")] if filename})
        image_objects = []
        assets = []
        for index, source in enumerate(sources):
            image_id = hashlib.sha256(source.encode()).hexdigest()[:32]
            image_objects.append({"type": "image", "x": 0, "y": index * 500,
                                  "imageId": image_id, "width": 840, "height": 200})
            assets.append(("board-0001", image_id, source))
        headers = [{"type": "header", "x": 0, "y": index * 500, "width": 840, "height": 56,
                    "title": task["title"], "topic": task.get("topic", ""), "color": "#263747",
                    "maxPoints": task.get("maxPoints", 0), "section": "zadania", "course": "mp"}
                   for index, task in enumerate(tasks)]
        extras=[{"type":"formula","x":20,"y":i*500+300,"width":220,"height":50,"fontSize":32,
                 "tex":r"f(x)=\frac{1}{2}x^2-3x+2","color":"#202631","stroke":2} for i in range(20)]
        extras += [{"type":"diagram","shape":shape,"dimensions":True,"x":20+i*260,"y":200,
                    "width":240,"height":240,"color":"#202631","stroke":2}
                   for i,shape in enumerate(["cylinder","cone","sphere"])]
        extras += [{"type":"diagram","shape":"plane","x":20,"y":560,"width":300,"height":160,"color":"#202631","stroke":2}]
        extras += [{"type":"diagram","shape":"axes","expression":f"{kind}(x)","functionName":name,"xUnit":"pi","xStep":.25,"yStep":.5,
                    "x":20+i*500,"y":800,"width":448,"height":280,"color":"#202631","stroke":2}
                   for i,(kind,name) in enumerate([("sin","f"),("cos","g"),("tan","h")])]
        results = []
        for index, scenario in enumerate(SCENARIOS):
            generated = subprocess.check_output(["node", "--input-type=module", "-e", GENERATOR,
                                                str(ROOT / "static/whiteboard-ink.mjs"), json.dumps(scenario)])
            strokes = json.loads(generated)
            path = Path(directory) / f"scenario-{index}.sqlite3"
            db = sqlite3.connect(path)
            db.row_factory = sqlite3.Row
            db.execute("CREATE TABLE users(id INTEGER PRIMARY KEY)")
            storage.init_whiteboard_db(db)
            db.execute("INSERT INTO wb_boards(id,title,created_at,updated_at) VALUES(?,?,?,?)",
                       ("board-0001", "Synthetic lesson", "test", "test"))
            db.executemany("INSERT INTO wb_assets(board_id,id,source_path) VALUES(?,?,?)", assets)
            db.commit()

            # First populate the legacy format, then run the real migration and verify
            # the complete decoded lesson before measuring the new database pages.
            original_execute = storage.execute
            storage.execute = db.execute
            try:
                values = [storage.validate_object(value, "board-0001")
                          for value in headers + image_objects + extras + strokes]
            finally:
                storage.execute = original_execute
            changes = [{"id": hashlib.sha256(f"object-{i}".encode()).hexdigest()[:32],
                        "version": i + 1, "order": i + 1, "deleted": False, "object": value}
                       for i, value in enumerate(values)]
            rows = [("board-0001", change["id"], encode(change["object"]).decode(), change["version"], 0,
                     hashlib.sha256(f"op-{change['id']}".encode()).hexdigest()[:32], change["order"])
                    for change in changes]
            blocks={}
            for row,change in zip(rows,changes):
                blocks.setdefault(storage.object_bucket(change["id"]),{})[change["id"]]={
                    "version":change["version"],"order":change["order"],"last_op":row[5],"object":change["object"]}
            comparisons={}
            for version in [1,2,3]:
                start=perf_counter()
                encoded=[encode_block(records,version=version) for records in blocks.values()]
                write_ms=round((perf_counter()-start)*1000)
                start=perf_counter()
                for packed,records in zip(encoded,blocks.values()):
                    assert decode_block(packed)==records
                comparisons[version]={"bytes":sum(map(len,encoded)),"writeMs":write_ms,
                                      "readMs":round((perf_counter()-start)*1000)}
            db.executemany("INSERT INTO wb_objects(board_id,id,payload,version,deleted,last_op,created_version) VALUES(?,?,?,?,?,?,?)", rows)
            db.commit()
            db.execute("VACUUM")
            legacy_bytes=path.stat().st_size
            original_execute=storage.execute
            storage.execute=db.execute
            try:
                storage._migrate_board(db,"board-0001")
                self_consistent=storage.board_records("board-0001")
                assert self_consistent == changes
                assert db.execute("SELECT COUNT(*) FROM wb_objects").fetchone()[0] == 0
                packed_bytes=db.execute("SELECT storage_bytes FROM wb_boards WHERE id='board-0001'").fetchone()[0]
                assert packed_bytes == db.execute("SELECT SUM(size) FROM wb_chunks").fetchone()[0]
            finally:
                storage.execute=original_execute
            db.commit()
            db.execute("VACUUM")
            db.close()
            document = {"changes": changes, "assets": [list(asset) for asset in assets]}
            payload = encode(document)
            compressed = zlib.compress(payload, level=6)
            assert zlib.decompress(compressed) == payload
            dense = dict(scenario, pressure=True, penObjects=len(strokes), totalObjects=len(values),
                         acceptedByCurrentObjectLimit=len(values) <= storage.MAX_OBJECTS,
                         storedPayloadBytes=sum(len(row[2].encode()) for row in rows),
                         legacySqliteBytes=legacy_bytes, snapshotBytes=len(payload),
                         compressedJsonBytes=len(compressed), storedCompressedBytes=packed_bytes,
                         compressedSqliteBytes=path.stat().st_size,
                         compressionComparison=comparisons,
                         losslessRoundTrip=True, fitsFiveMB=packed_bytes <= LIMIT)
            results.append(dense)

        print(json.dumps({"synthetic": True, "maxBytes": LIMIT, "currentObjectLimit": storage.MAX_OBJECTS,
                          "courseImages": len(sources),
                          "formulaAndDiagramObjects":len(extras),
                          "sharedCourseImageBytes": sum((ROOT / "zadania/kurs" / source).stat().st_size for source in sources),
                          "note": "Real storage migration and decoder; course images remain shared source files. SQLite page sizes are measured after VACUUM; PostgreSQL physical usage was not measured.",
                          "scenarios": results}, indent=2))


if __name__ == "__main__":
    main()
