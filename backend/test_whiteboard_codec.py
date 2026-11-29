import copy
import json
import random
import struct
import unittest
from unittest.mock import patch
import zlib

from whiteboard_codec import MAGIC, decode_block, encode_block


class WhiteboardCodecTests(unittest.TestCase):
    def test_every_saved_coordinate_and_pressure_survives_exactly(self):
        rng = random.Random(9812)
        records = {}
        for index in range(120):
            count = rng.randint(2, 1200)
            value = {"type": "erase" if index % 3 == 0 else "pen", "x": -103.23, "y": 552.01,
                     "color": "#202631", "stroke": 2, "smooth": True,
                     "points": [rng.randint(-10000000, 10000000) / 100 for _ in range(count * 2)]}
            if index % 2 and value["type"] == "pen":
                value.update(pressure=True, pressures=[rng.randint(0, 100) / 100 for _ in range(count)])
            if index % 4==1 and value['type']=='pen':value['penStyle']='soft'
            records[str(index)] = {"version": index + 1, "order": index + 1, "last_op": f"op-{index}", "object": value}
        before = copy.deepcopy(records)
        for version in [1, 2]:
            with self.subTest(version=version):
                self.assertEqual(decode_block(encode_block(records,version=version)), records)
        self.assertEqual(records, before)

    def test_legacy_ink_and_non_ink_objects_and_tombstones_keep_their_shape(self):
        values = [None, {"type": "pen", "points": [0, 0, 30, -14]},
                  {"type": "text", "text": "Zażółć <script> x²"},
                  {"type": "image", "imageId": "source-image"},
                  {"type": "formula", "tex": r"\frac{a}{b}"},
                  {"type": "calculator", "params": {"n": "25"}, "resultTex": "2^3"},
                  {"type": "diagram", "shape": "axes", "xStep": 0.25},
                  {"type": "header", "title": "Lekcja 9", "maxPoints": 4}]
        records = {str(i): {"version": i + 1, "order": i + 1, "last_op": str(i), "object": value}
                   for i, value in enumerate(values)}
        self.assertEqual(decode_block(encode_block(records)), records)

    def test_bad_versions_and_truncation_are_not_silently_accepted(self):
        good = encode_block({})
        for encoded in [b"", b"DSWB\x03" + good[5:], good[:-1], good + b"extra",
                        MAGIC + zlib.compress(struct.pack("<I", 900) + b"{}")]:
            with self.subTest(size=len(encoded)), self.assertRaises(ValueError):
                decode_block(encoded)

    def test_decompression_and_object_count_are_bounded(self):
        with patch("whiteboard_codec.MAX_RAW_BYTES", 32):
            with self.assertRaises(ValueError):
                decode_block(MAGIC + zlib.compress(b"x" * 100000))
        with patch("whiteboard_codec.MAX_BLOCK_OBJECTS", 1):
            with self.assertRaises(ValueError):
                encode_block({"one": {}, "two": {}})

    def test_small_strokes_benefit_from_shared_block_metadata(self):
        records = {str(i): {"version": i + 1, "order": i + 1, "last_op": f"operation-{i}",
                           "object": {"type": "pen", "color": "#202631", "stroke": 2, "smooth": True,
                                      "points": [0, 0, 1.05, -2.01, 2.03, -3.04]}}
                   for i in range(100)}
        self.assertLess(len(encode_block(records)), len(json.dumps(records).encode()) // 4)
