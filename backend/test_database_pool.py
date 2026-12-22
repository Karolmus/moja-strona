import os
from concurrent.futures import ThreadPoolExecutor
from unittest import TestCase
from unittest.mock import patch

from flask import Flask, g

import auth_storage as storage
import database_pool as pooling


class FakeConnection:
    def __init__(self):
        self.pending=[];self.committed=[];self.rollbacks=0;self.closed=False;self.broken=False

    def rollback(self):
        if self.broken:raise RuntimeError('broken connection')
        self.pending.clear();self.rollbacks+=1

    def commit(self):
        self.committed.extend(self.pending);self.pending.clear()

    def close(self):
        self.closed=True


class FakePool:
    created=[]

    def __init__(self,url,**options):
        self.url=url;self.options=options;self.opened=False;self.closed=False;self.returned=[];self.connection=None;self.fail=False
        self.created.append(self)

    def open(self):
        self.opened=True

    def close(self,timeout):
        self.closed=True

    def getconn(self):
        if self.fail:raise TimeoutError('no available connection')
        if self.connection is None or self.connection.closed:self.connection=FakeConnection()
        return self.connection

    def putconn(self,connection):
        self.returned.append(connection)


class DatabasePoolTests(TestCase):
    def setUp(self):
        self.app=Flask(__name__);storage.register_auth_db(self.app)
        self.patches=[patch.object(pooling,'ConnectionPool',FakePool),patch.object(pooling,'_pool',None),patch.object(pooling,'_identity',None),
                      patch.object(storage,'database_engine',return_value='postgres'),patch.dict(os.environ,{'DATABASE_URL':'postgresql://test.invalid/isolated','DATABASE_POOL_MAX':'6'})]
        FakePool.created=[]
        for item in self.patches:item.start()

    def tearDown(self):
        pooling.close()
        for item in reversed(self.patches):item.stop()

    def test_requests_reuse_connections_and_never_implicitly_commit(self):
        with self.app.app_context():
            first=storage.get_db();self.assertIs(storage.get_db(),first);first.pending.append('discard')
        self.assertEqual(first.pending,[]);self.assertEqual(first.committed,[]);self.assertFalse(first.closed)
        with self.app.app_context():
            second=storage.get_db();self.assertIs(first,second);second.pending.append('saved');second.commit()
        self.assertEqual(second.committed,['saved']);self.assertEqual(len(FakePool.created),1);self.assertEqual(first.rollbacks,2)
        self.assertEqual(len(FakePool.created[0].returned),2)

    def test_exception_discards_unfinished_changes_and_returns_the_connection(self):
        with self.assertRaises(ValueError):
            with self.app.app_context():
                connection=storage.get_db();connection.pending.append('unfinished');raise ValueError('failure')
        self.assertEqual(connection.pending,[]);self.assertEqual(FakePool.created[0].returned,[connection])

    def test_broken_connections_are_closed_and_replaced(self):
        with self.app.app_context():
            first=storage.get_db();first.broken=True
        self.assertTrue(first.closed)
        with self.app.app_context():self.assertIsNot(storage.get_db(),first)

    def test_pool_is_lazy_bounded_and_created_once_under_thread_contention(self):
        self.assertEqual(FakePool.created,[])
        with ThreadPoolExecutor(max_workers=8) as executor:
            pools=list(executor.map(lambda _:pooling.get_pool('postgresql://test.invalid/isolated',storage.dict_row),range(32)))
        self.assertEqual(len(FakePool.created),1);self.assertTrue(all(pool is pools[0] for pool in pools));self.assertTrue(pools[0].opened)
        self.assertEqual(pools[0].options['min_size'],0);self.assertEqual(pools[0].options['max_size'],6);self.assertEqual(pools[0].options['max_idle'],60)
        self.assertIsNone(pools[0].options['kwargs']['prepare_threshold'])

    def test_forks_and_configuration_changes_do_not_reuse_the_wrong_pool(self):
        with patch.object(pooling.os,'getpid',return_value=100):first=pooling.get_pool('first',storage.dict_row)
        with patch.object(pooling.os,'getpid',return_value=200):
            second=pooling.get_pool('first',storage.dict_row);self.assertIsNot(first,second);self.assertFalse(first.closed)
            third=pooling.get_pool('second',storage.dict_row);self.assertTrue(second.closed);self.assertIsNot(second,third)

    def test_checkout_failure_does_not_leave_an_incomplete_lease(self):
        pool=pooling.get_pool(os.environ['DATABASE_URL'],storage.dict_row);pool.fail=True
        with self.app.app_context():
            with self.assertRaises(TimeoutError):storage.get_db()
            self.assertNotIn('db',g);self.assertNotIn('db_pool',g)
        self.assertEqual(pool.returned,[])

    def test_sqlite_keeps_its_existing_connection_lifecycle(self):
        import tempfile
        with tempfile.TemporaryDirectory() as root,patch.object(storage,'database_engine',return_value='sqlite'),patch.dict(os.environ,{'DATABASE_PATH':root+'/test.sqlite3'}):
            with self.app.app_context():
                connection=storage.get_db();connection.execute('CREATE TABLE sample(value INTEGER)');connection.commit()
            with self.assertRaises(Exception):connection.execute('SELECT 1')
        self.assertEqual(FakePool.created,[])
