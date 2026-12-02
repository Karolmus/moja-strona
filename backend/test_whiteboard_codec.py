import copy
import json
import random
import struct
import unittest
from unittest.mock import patch
import zlib

from whiteboard_codec import FIELDS, MAGIC, decode_block, encode_block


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
        for version in [1, 2, 3]:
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
        for encoded in [b"", b"DSWB\x04" + good[5:], good[:-1], good + b"extra",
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

    def test_compact_ids_optional_fields_and_future_metadata_are_lossless(self):
        keys=['0123456789abcdef0123456789abcdef','01234567-89ab-cdef-0123-456789abcdef','ABCDEF0123456789ABCDEF0123456789','inne-źródło']
        records={key:{'version':index+4,'order':index+1,'last_op':keys[-index-1],'object':{'type':'diagram','shape':'triangle','vertices':[.123456,0,1,1,0,1],
                     'showRadius':False,'functions':[{'functionName':'g','expression':'-f(x)','functionRefs':{'f':keys[0]}}],'future':{'label':'α','value':None}},'futureRecord':{'value':True}}
                 for index,key in enumerate(keys)}
        original=copy.deepcopy(records)
        self.assertEqual(decode_block(encode_block(records)),original);self.assertEqual(records,original)

    def test_version_three_rejects_bad_field_masks_and_identifier_tables(self):
        def block(metadata,table=b''):
            header=json.dumps(metadata).encode();return MAGIC+zlib.compress(struct.pack('<I',len(header))+header+table)
        for encoded in [block([[[True]],{}]),block([[[1]],{}]),block([[None],{}],b'\x09'),block([[None],{}],b'\x00'+b'a'*15),
                        block([[],{'0':{}}]),block([[None],{'0':{'version':4}}]),block([{},{}])]:
            with self.subTest(encoded=encoded),self.assertRaises(ValueError):decode_block(encoded)

    def test_version_three_is_smaller_than_version_two_for_normal_pen_records(self):
        records={f'{i:032x}':{'version':i+1,'order':i+1,'last_op':f'{i+1024:032x}','object':{'type':'pen','x':i*13.25,'y':20,'color':'#202631','stroke':3,
                 'smooth':True,'penStyle':'soft','points':[0,0,1.05,-2.01,2.03,-3.04]}} for i in range(100)}
        self.assertLess(len(encode_block(records,version=3)),len(encode_block(records,version=2)))

    def test_appending_a_field_keeps_older_optional_fields_readable(self):
        records={'one':{'version':2,'order':1,'last_op':'operation','object':{'type':'diagram','shape':'axes','future':{'label':'α'}}}}
        packed=encode_block(records)
        with patch('whiteboard_codec.FIELDS',(*FIELDS,'future')),patch('whiteboard_codec.FIELD_SET',frozenset((*FIELDS,'future'))):
            self.assertEqual(decode_block(packed),records)
