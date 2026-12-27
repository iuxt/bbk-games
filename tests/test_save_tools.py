import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from tools.change_stat import find_characters, set_stat
from tools.dump_lqf import gbk_str

ROOT = Path(__file__).resolve().parents[1]


class SaveToolsTests(unittest.TestCase):
    def test_player_totals_with_hidden_bonus_and_no_magic_chain(self):
        def word(n):
            return n.to_bytes(2, "little")

        name = "柳清风".encode("gbk")
        stats = [1, 150, 120, 100, 80, 35, 32, 255, 20, 24, 0]
        totals = [150, 100, 35, 32, 274, 20, 24]  # 身法超上限的装备加成
        actor = (word(1) + word(1) + bytes(12) + word(len(name)) + name
                 + b"".join(map(word, stats)) + bytes(34)
                 + (word(8) + bytes(16)) * 6 + b"".join(map(word, totals)))
        chars = find_characters(actor.hex())
        out = bytes.fromhex(set_stat(actor.hex(), "柳清风", "luck", 1, chars))
        self.assertEqual(out[-6:], word(274) + word(20) + word(1))
        self.assertEqual(find_characters(out.hex())[0]["luck"], 1)

        for version in range(6, 12):
            header = (bytes(4) + word(0x6176) + word(version) + bytes(14)
                      + bytes(10 if version >= 10 else 6) + word(1))
            with self.subTest(version=version):
                self.assertEqual(find_characters((header + actor).hex())[0]["total_offset"],
                                 len(header + actor) - 14)
                with self.assertRaises(ValueError):
                    find_characters((header + actor[:-1]).hex())

    def test_spell_names_follow_mrs_field_offsets(self):
        dump = subprocess.check_output(
            [sys.executable, "tools/dump_lqf.py"], cwd=ROOT, text=True
        )
        self.assertIn("[0] MRS type=3 index=1  name='培元术'", dump)
        self.assertIn("[1] MRS type=1 index=1  name='飞剑斩'", dump)
        self.assertIn("[16] MRS type=3 index=3  name='老子回天术'", dump)
        self.assertEqual(gbk_str(b"NAME\xff\xffNEXT", 0, 6), "NAME")

    def test_reject_out_of_range_stats_before_any_write(self):
        name = "柳清风".encode("gb2312")
        raw = bytes([len(name), 0]) + name + bytes([1, 0]) + bytes(20)
        chars = find_characters(raw.hex())
        self.assertEqual(chars[0]["name"], "柳清风")
        for key, invalid in [("level", 0), ("level", 100), ("level", 65536),
                             ("hp", -1), ("exp", 65536), ("speed", 256),
                             ("luck", 256), ("lingli", 256)]:
            with self.subTest(key=key, value=invalid), self.assertRaises(ValueError):
                set_stat(raw.hex(), "柳清风", key, invalid, chars)

        with tempfile.TemporaryDirectory() as tmp:
            save = Path(tmp) / "save.json"
            before = json.dumps({"data": raw.hex()})
            save.write_text(before)
            def run(*changes):
                return subprocess.run(
                    [sys.executable, "tools/change_stat.py", str(save), *changes, "--in-place"],
                    cwd=ROOT, text=True, capture_output=True,
                )
            bad = run("柳清风:42", "柳清风:exp=65536")
            self.assertNotEqual(bad.returncode, 0)
            self.assertIn("超出范围", bad.stderr)
            self.assertEqual(save.read_text(), before)

            good = run("柳清风:99", "柳清风:exp=65535", "柳清风:speed=255")
            self.assertEqual(good.returncode, 0, good.stderr)
            after = find_characters(json.loads(save.read_text())["data"])[0]
            self.assertEqual((after["level"], after["exp"], after["speed"]), (99, 65535, 255))
