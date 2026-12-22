"""One lazy, bounded PostgreSQL connection pool per application process."""

import atexit
import os
import threading

try:
    from psycopg_pool import ConnectionPool
except ImportError:
    ConnectionPool = None

_lock = threading.Lock()
_pool = None
_identity = None


def get_pool(url, row_factory):
    global _pool, _identity
    identity = (os.getpid(), url)
    with _lock:
        if _pool is not None and _identity == identity:
            return _pool
        if ConnectionPool is None:
            raise RuntimeError('Zainstaluj zależności backendu z obsługą psycopg[pool].')
        if _pool is not None and _identity[0] == identity[0]:
            _pool.close(timeout=2)
        maximum = int(os.environ.get('DATABASE_POOL_MAX', '6'))
        if not 1 <= maximum <= 32:
            raise RuntimeError('DATABASE_POOL_MAX musi mieścić się w zakresie 1-32.')
        pool = ConnectionPool(url, kwargs={'row_factory':row_factory,'connect_timeout':8,'prepare_threshold':None},
                              min_size=0, max_size=maximum, max_idle=60, max_lifetime=1800,
                              timeout=10, open=False, name='application')
        pool.open()
        _pool, _identity = pool, identity
        return pool


def release(pool, connection):
    # Teardown must discard unfinished writes, never implicitly commit them.
    try:
        connection.rollback()
    except Exception:
        connection.close()
    finally:
        pool.putconn(connection)


def close():
    global _pool, _identity
    with _lock:
        pool, identity = _pool, _identity
        _pool = _identity = None
    if pool is not None and identity[0] == os.getpid():
        pool.close(timeout=2)


atexit.register(close)
