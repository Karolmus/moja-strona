"""Versioned, lossless blocks of validated whiteboard objects."""

import copy
import json
import struct
import zlib

FORMAT_VERSION = 2
MAGIC_PREFIX = b"DSWB"
MAGIC = MAGIC_PREFIX + bytes([FORMAT_VERSION])
MAX_RAW_BYTES = 32 * 1024 * 1024
MAX_BLOCK_OBJECTS = 1024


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
    if version not in {1, 2}:
        raise ValueError("Unknown whiteboard format")
    if len(records) > MAX_BLOCK_OBJECTS:
        raise ValueError("Too many objects in one block")
    metadata = copy.deepcopy(records)
    stream = bytearray()
    for record in metadata.values():
        value = record["object"]
        if not value or value["type"] not in {"pen", "erase"}:
            continue
        points = value.pop("points")
        pressures = value.pop("pressures", None)
        value["_ink"] = {"offset": len(stream), "count": len(points) // 2, "pressure": pressures is not None}
        previous = [0, 0]
        previous_delta = [0, 0]
        previous_pressure = 0
        for index in range(len(points) // 2):
            for axis in range(2):
                coordinate = round(points[index * 2 + axis] * 100)
                delta = coordinate - previous[axis]
                _integer(stream, delta - previous_delta[axis] if version == 2 else delta)
                previous_delta[axis] = delta
                previous[axis] = coordinate
            if pressures is not None:
                pressure = round(pressures[index] * 100)
                if version == 2:
                    _integer(stream, pressure - previous_pressure)
                else:
                    stream.append(pressure)
                previous_pressure = pressure
    header = json.dumps(metadata, ensure_ascii=False, separators=(",", ":")).encode()
    raw = struct.pack("<I", len(header)) + header + stream
    if len(raw) > MAX_RAW_BYTES:
        raise ValueError("Whiteboard block is too large")
    return MAGIC_PREFIX + bytes([version]) + zlib.compress(raw, level=6)


def decode_block(encoded):
    encoded = bytes(encoded)
    if len(encoded) < 5 or encoded[:4] != MAGIC_PREFIX or encoded[4] not in {1, 2}:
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
    records = json.loads(raw[4:4 + header_size])
    if not isinstance(records, dict) or len(records) > MAX_BLOCK_OBJECTS:
        raise ValueError("Invalid whiteboard records")
    data = raw[4 + header_size:]
    for record in records.values():
        value = record["object"]
        ink = value.pop("_ink", None) if value else None
        if ink is None:
            continue
        if not 2 <= ink["count"] <= 1200 or not 0 <= ink["offset"] <= len(data):
            raise ValueError("Invalid ink length")
        position, previous, points, pressures = ink["offset"], [0, 0], [], []
        previous_delta = [0, 0]
        previous_pressure = 0
        for _ in range(ink["count"]):
            for axis in range(2):
                delta, position = _read_integer(data, position)
                if version == 2:
                    delta += previous_delta[axis]
                previous_delta[axis] = delta
                previous[axis] += delta
                points.append(previous[axis] / 100)
            if ink["pressure"]:
                if version == 2:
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
