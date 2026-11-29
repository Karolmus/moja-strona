"""Compare lossless compression only on the isolated preview's existing blocks."""

import bz2
import json
import lzma
from pathlib import Path
import sqlite3
import sys
import time
import zlib

PREVIEW = Path('/var/folders/yn/y7tvt6vn5rj5y2k3qxqq3p3r0000gn/T/ds-whiteboard-h0xcxo_b/preview.sqlite3')


def main():
    sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'backend'))
    from whiteboard_codec import decode_block,encode_block
    with sqlite3.connect(f'file:{PREVIEW}?mode=ro',uri=True) as db:
        encoded=[bytes(row[0]) for row in db.execute('SELECT payload FROM wb_chunks')]
    raw=[zlib.decompress(encode_block(decode_block(block),version=2)[5:]) for block in encoded]
    options={
        'zlib-6':(lambda value:zlib.compress(value,6),zlib.decompress),
        'zlib-9':(lambda value:zlib.compress(value,9),zlib.decompress),
        'bzip2-3':(lambda value:bz2.compress(value,compresslevel=3),bz2.decompress),
        'lzma-0':(lambda value:lzma.compress(value,preset=0),lzma.decompress),
        'lzma-1':(lambda value:lzma.compress(value,preset=1),lzma.decompress),
    }
    try:
        from compression import zstd
        options['zstd-3']=(lambda value:zstd.compress(value,level=3),zstd.decompress)
        options['zstd-9']=(lambda value:zstd.compress(value,level=9),zstd.decompress)
    except ImportError:
        pass
    results={}
    for name,(compress,decompress) in options.items():
        start=time.perf_counter();packed=[compress(value) for value in raw];write=time.perf_counter()-start
        start=time.perf_counter()
        assert all(decompress(value)==original for value,original in zip(packed,raw))
        results[name]={'bytes':sum(map(len,packed)),'writeMs':round(write*1000),'readMs':round((time.perf_counter()-start)*1000)}
    print(json.dumps({'blocks':len(raw),'rawBytes':sum(map(len,raw)),'formats':results},indent=2))


if __name__=='__main__':
    main()
