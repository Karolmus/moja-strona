"""Versioned, lossless blocks of validated whiteboard objects."""

import json
import re
import struct
import zlib

FORMAT_VERSION = 3
MAGIC_PREFIX = b"DSWB"
MAGIC = MAGIC_PREFIX + bytes([FORMAT_VERSION])
MAX_RAW_BYTES = 32 * 1024 * 1024
MAX_BLOCK_OBJECTS = 1024
# Bit zero holds unknown fields; append fields only to preserve existing bit positions.
FIELDS = tuple('type x y color stroke smooth pressure penStyle rotation lineStyle width height imageId tex fontSize text shape dimensions vertices showRadius showHeight diagonal functionName expression functionRefs functions xStep yStep xUnit curveColor params result mode resultTex title topic section course maxPoints groupId _ink'.split())
FIELD_SET = frozenset(FIELDS)
HEX_ID = re.compile(r'[0-9a-f]{32}')
UUID_ID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')


def _identifier(stream, value):
    if not isinstance(value,str):raise ValueError('Invalid record identifier')
    if HEX_ID.fullmatch(value):
        stream.append(0);stream.extend(bytes.fromhex(value))
    elif UUID_ID.fullmatch(value):
        stream.append(1);stream.extend(bytes.fromhex(value.replace('-','')))
    else:
        encoded=value.encode('utf-8')
        if len(encoded)>256:raise ValueError('Record identifier is too long')
        stream.append(2);_integer(stream,len(encoded));stream.extend(encoded)


def _read_identifier(data, position):
    if position>=len(data):raise ValueError('Truncated identifier')
    kind=data[position];position+=1
    if kind in {0,1}:
        if position+16>len(data):raise ValueError('Truncated identifier')
        value=bytes(data[position:position+16]).hex();position+=16
        if kind==1:value=f'{value[:8]}-{value[8:12]}-{value[12:16]}-{value[16:20]}-{value[20:]}'
    elif kind==2:
        length,position=_read_integer(data,position)
        if not 0<=length<=256 or position+length>len(data):raise ValueError('Invalid identifier length')
        value=bytes(data[position:position+length]).decode('utf-8');position+=length
    else:raise ValueError('Unknown identifier format')
    return value,position


def _pack_object(value):
    if value is None:return None
    mask=0;values=[]
    for index,key in enumerate(FIELDS,1):
        if key in value:mask|=1<<index;values.append(value[key])
    extra={key:item for key,item in value.items() if key not in FIELD_SET}
    if extra:mask|=1;values.append(extra)
    return [mask,*values]


def _unpack_object(value):
    if value is None:return None
    if not isinstance(value,list) or not value or type(value[0]) is not int:raise ValueError('Invalid object fields')
    mask=value[0]
    if not 0<=mask<1<<(len(FIELDS)+1) or len(value)!=mask.bit_count()+1:raise ValueError('Invalid object field mask')
    result={};offset=1
    for index,key in enumerate(FIELDS,1):
        if mask&(1<<index):result[key]=value[offset];offset+=1
    if mask&1:
        extra=value[offset]
        if not isinstance(extra,dict) or result.keys()&extra.keys():raise ValueError('Invalid extra object fields')
        result.update(extra)
    return result


def _integer(stream, value):
    unsigned = value * 2 if value >= 0 else -value * 2 - 1
    while unsigned >= 128:
        stream.append((unsigned & 127) | 128)
        unsigned >>= 7
    stream.append(unsigned)


def _read_integer(data, position):
    unsigned, shift = 0, 0
    while True:
        if position >= len(data) or shift > 28:
            raise ValueError("Truncated ink")
        part = data[position]
        position += 1
        unsigned |= (part & 127) << shift
        if part < 128:
            return (unsigned // 2 if unsigned % 2 == 0 else -(unsigned // 2) - 1), position
        shift += 7


def encode_block(records, *, version=None):
    version = FORMAT_VERSION if version is None else version
    if version not in {1, 2, 3}:
        raise ValueError("Unknown whiteboard format")
    if len(records) > MAX_BLOCK_OBJECTS:
        raise ValueError("Too many objects in one block")
    metadata = {}
    stream = bytearray()
    for key,source in records.items():
        original=source['object']
        value=dict(original) if original is not None else None
        metadata[key]={**source,'object':value}
        if not value or value["type"] not in {"pen", "erase"}:
            continue
        points = value.pop("points")
        pressures = value.pop("pressures", None)
        value["_ink"] = [len(stream),len(points)//2,pressures is not None] if version==3 else {"offset": len(stream), "count": len(points) // 2, "pressure": pressures is not None}
        previous = [0, 0]
        previous_delta = [0, 0]
        previous_pressure = 0
        for index in range(len(points) // 2):
            for axis in range(2):
                coordinate = round(points[index * 2 + axis] * 100)
                delta = coordinate - previous[axis]
                _integer(stream, delta - previous_delta[axis] if version >= 2 else delta)
                previous_delta[axis] = delta
                previous[axis] = coordinate
            if pressures is not None:
                pressure = round(pressures[index] * 100)
                if version >= 2:
                    _integer(stream, pressure - previous_pressure)
                else:
                    stream.append(pressure)
                previous_pressure = pressure
    table=bytearray()
    if version==3:
        objects=[];extras={}
        for index,(key,record) in enumerate(metadata.items()):
            _identifier(table,key);_integer(table,record['version']);_integer(table,record['order']-record['version']);_identifier(table,record['last_op'])
            objects.append(_pack_object(record['object']))
            extra={key:value for key,value in record.items() if key not in {'version','order','last_op','object'}}
            if extra:extras[str(index)]=extra
        metadata=[objects,extras]
    header = json.dumps(metadata, ensure_ascii=False, separators=(",", ":")).encode()
    raw = struct.pack("<I", len(header)) + header + table + stream
    if len(raw) > MAX_RAW_BYTES:
        raise ValueError("Whiteboard block is too large")
    return MAGIC_PREFIX + bytes([version]) + zlib.compress(raw, level=6)


def decode_block(encoded):
    encoded = bytes(encoded)
    if len(encoded) < 5 or encoded[:4] != MAGIC_PREFIX or encoded[4] not in {1, 2, 3}:
        raise ValueError("Unknown whiteboard format")
    version = encoded[4]
    decoder = zlib.decompressobj()
    raw = decoder.decompress(encoded[5:], MAX_RAW_BYTES + 1)
    if len(raw) > MAX_RAW_BYTES or not decoder.eof or decoder.unused_data:
        raise ValueError("Invalid whiteboard block")
    if len(raw) < 4:
        raise ValueError("Truncated whiteboard block")
    header_size = struct.unpack("<I", raw[:4])[0]
    if header_size > len(raw) - 4:
        raise ValueError("Invalid whiteboard header")
    metadata = json.loads(raw[4:4 + header_size])
    data = memoryview(raw)[4 + header_size:]
    if version==3:
        if not isinstance(metadata,list) or len(metadata)!=2 or not isinstance(metadata[0],list) or not isinstance(metadata[1],dict):raise ValueError('Invalid whiteboard metadata')
        objects,extras=metadata
        if len(objects)>MAX_BLOCK_OBJECTS or any(not key.isdigit() or not 0<=int(key)<len(objects) or not isinstance(value,dict) or {'version','order','last_op','object'}&value.keys() for key,value in extras.items()):raise ValueError('Invalid record metadata')
        records={};position=0
        for index,value in enumerate(objects):
            key,position=_read_identifier(data,position);revision,position=_read_integer(data,position);order_delta,position=_read_integer(data,position);operation,position=_read_identifier(data,position)
            if key in records or revision<1 or revision+order_delta<1:raise ValueError('Invalid record revision')
            records[key]={**extras.get(str(index),{}),'version':revision,'order':revision+order_delta,'last_op':operation,'object':_unpack_object(value)}
        data=data[position:]
    else:
        records=metadata
        if not isinstance(records,dict) or len(records)>MAX_BLOCK_OBJECTS:raise ValueError('Invalid whiteboard records')
    for record in records.values():
        value = record["object"]
        ink = value.pop("_ink", None) if value else None
        if ink is None:
            continue
        if version==3:
            if not isinstance(ink,list) or len(ink)!=3:raise ValueError('Invalid ink metadata')
            ink={'offset':ink[0],'count':ink[1],'pressure':ink[2]}
        if not isinstance(ink,dict) or type(ink.get('count')) is not int or type(ink.get('offset')) is not int or type(ink.get('pressure')) is not bool:raise ValueError('Invalid ink metadata')
        if not 2 <= ink["count"] <= 1200 or not 0 <= ink["offset"] <= len(data):
            raise ValueError("Invalid ink length")
        position, previous, points, pressures = ink["offset"], [0, 0], [], []
        previous_delta = [0, 0]
        previous_pressure = 0
        for _ in range(ink["count"]):
            for axis in range(2):
                delta, position = _read_integer(data, position)
                if version >= 2:
                    delta += previous_delta[axis]
                previous_delta[axis] = delta
                previous[axis] += delta
                points.append(previous[axis] / 100)
            if ink["pressure"]:
                if version >= 2:
                    delta, position = _read_integer(data, position)
                    pressure = previous_pressure + delta
                else:
                    if position >= len(data):
                        raise ValueError("Invalid ink pressure")
                    pressure = data[position]
                    position += 1
                if not 0 <= pressure <= 100:
                    raise ValueError("Invalid ink pressure")
                pressures.append(pressure / 100)
                previous_pressure = pressure
        value["points"] = points
        if ink["pressure"]:
            value["pressures"] = pressures
    return records
