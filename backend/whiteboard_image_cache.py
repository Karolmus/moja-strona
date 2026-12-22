"""Bounded process-local cache for immutable, content-addressed image payloads."""

from collections import OrderedDict
from concurrent.futures import Future
import threading
import time


class ImageCache:
    def __init__(self, max_bytes=16 * 1024 * 1024, max_items=256, ttl=900, clock=time.monotonic):
        self.max_bytes=max(0,max_bytes);self.max_items=max_items;self.ttl=ttl;self.clock=clock
        self._lock=threading.Lock();self._items=OrderedDict();self._pending={};self._size=0

    def _expire(self, now):
        for key in [key for key,(_data,expires) in self._items.items() if expires<=now]:
            self._size-=len(self._items.pop(key)[0])

    def _put(self, key, data):
        if not data or len(data)>self.max_bytes or self.max_items<=0:return
        previous=self._items.pop(key,None)
        if previous:self._size-=len(previous[0])
        self._items[key]=(data,self.clock()+self.ttl);self._size+=len(data)
        while self._size>self.max_bytes or len(self._items)>self.max_items:
            _key,(old,_expires)=self._items.popitem(last=False);self._size-=len(old)

    def put(self, key, data):
        with self._lock:
            self._expire(self.clock());self._put(key,bytes(data))

    def get(self, key, load):
        with self._lock:
            self._expire(self.clock())
            item=self._items.get(key)
            if item:
                self._items.move_to_end(key);return item[0]
            pending=self._pending.get(key);owner=pending is None
            if owner:pending=Future();self._pending[key]=pending
        if not owner:return pending.result()
        try:
            data=load();data=bytes(data) if data is not None else None
            with self._lock:self._put(key,data)
            pending.set_result(data)
            return data
        except BaseException as error:
            pending.set_exception(error);raise
        finally:
            with self._lock:
                if self._pending.get(key) is pending:del self._pending[key]

    def clear(self):
        with self._lock:self._items.clear();self._size=0

    def usage(self):
        with self._lock:
            self._expire(self.clock());return {'bytes':self._size,'items':len(self._items),'pending':len(self._pending)}
