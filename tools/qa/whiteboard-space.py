"""Read-only audit of whiteboard representation and duplicate image bytes."""

import hashlib
import json
from pathlib import Path
import sqlite3
import sys

ROOT=Path(__file__).resolve().parents[2]
DB=Path('/var/folders/yn/y7tvt6vn5rj5y2k3qxqq3p3r0000gn/T/ds-whiteboard-h0xcxo_b/preview.sqlite3')


def main():
    sys.path.insert(0,str(ROOT/'backend'))
    from whiteboard_codec import decode_block
    with sqlite3.connect(f'file:{DB}?mode=ro',uri=True) as db:
        tables={row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if 'wb_image_blobs' in tables:
            images=[bytes(row[0]) for row in db.execute('SELECT COALESCE(b.data,i.data) FROM wb_images i LEFT JOIN wb_image_blobs b ON b.id=i.blob_id')]
            physical_bytes=db.execute('SELECT COALESCE(SUM(length(data)),0) FROM wb_image_blobs').fetchone()[0]
        else:
            images=[bytes(row[0]) for row in db.execute('SELECT data FROM wb_images')]
            physical_bytes=sum(map(len,images))
        unique={hashlib.sha256(raw).hexdigest():len(raw) for raw in images}
        objects=[record['object'] for row in db.execute('SELECT payload FROM wb_chunks') for record in decode_block(row[0]).values()]
        duplicate_points=0
        for value in objects:
            if not value or value.get('type')!='pen':continue
            points=value['points'];pressure=value.get('pressures')
            duplicate_points+=sum(points[i:i+2]==points[i-2:i] and (pressure is None or pressure[i//2]==pressure[i//2-1])
                                  for i in range(2,len(points),2))
        print(json.dumps({'imageReferences':len(images),'bytesIfEachBoardKeptACopy':sum(map(len,images)),
                          'storedOriginalBytes':physical_bytes,'uniqueImages':len(unique),'uniqueImageBytes':sum(unique.values()),
                          'courseImageReferencesWithoutBinaryCopies':db.execute('SELECT COUNT(*) FROM wb_assets').fetchone()[0],
                          'objectRecords':len(objects),'deletionMarkersRetainedForSyncAndUndo':sum(value is None for value in objects),
                          'exactRepeatedInkSamplesIncludingTapEndpoints':duplicate_points,
                          'sqliteFileBytes':DB.stat().st_size,'sqliteReusablePages':db.execute('PRAGMA freelist_count').fetchone()[0]},indent=2))


if __name__=='__main__':main()
