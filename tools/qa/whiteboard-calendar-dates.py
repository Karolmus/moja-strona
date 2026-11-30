"""Set dates on disposable calendar fixtures, never on production data."""
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
from datetime import datetime

path=Path(os.environ['WHITEBOARD_PREVIEW_DB']).resolve()
relative=path.relative_to(Path(tempfile.gettempdir()).resolve())
if len(relative.parts)!=2 or not relative.parts[0].startswith('ds-whiteboard-') or relative.parts[1]!='preview.sqlite3':
    raise RuntimeError('An isolated preview database is required.')
with sqlite3.connect(path,timeout=10) as db:
    for item in json.load(sys.stdin):
        if datetime.fromisoformat(item['created_at']).tzinfo is None:raise ValueError('Use a timezone-aware date.')
        result=db.execute("UPDATE wb_boards SET created_at=? WHERE id=? AND owner_id IN (SELECT id FROM users WHERE email LIKE 'calendar-student-%')",(item['created_at'],item['id']))
        if result.rowcount!=1:raise RuntimeError('Not a disposable calendar board.')
