"""Tests for the second checker: python3 -m unittest discover checker"""

import copy
import json
import pathlib
import unittest

from certcheck import check, text_nodes
from textstream import compare

HERE = pathlib.Path(__file__).parent
CERTS = [json.loads(line) for line in (HERE / "fixtures" / "usc01-head.jsonl").read_text(encoding="utf-8").splitlines()]


def run(c):
    return check(c["input"], c["xml"], c["spans"], c["tokens"])


class Certificates(unittest.TestCase):
    def test_editor_certificates_pass(self):
        for c in CERTS:
            with self.subTest(c["id"]):
                self.assertTrue(run(c).ok, run(c).reason)

    def test_changed_character_fails(self):
        c = copy.deepcopy(CERTS[6])
        i = c["xml"].index("States")
        c["xml"] = c["xml"][:i] + "Stotes" + c["xml"][i + 6 :]
        r = run(c)
        self.assertFalse(r.ok)
        self.assertIn("text differs", r.reason)

    def test_dropped_token_fails(self):
        c = copy.deepcopy(CERTS[6])
        c["tokens"].pop()
        self.assertIn("in no text node or token", run(c).reason)

    def test_widened_range_fails(self):
        c = copy.deepcopy(CERTS[6])
        c["spans"][1][0][0] -= 1
        self.assertFalse(run(c).ok)

    def test_extra_text_node_fails(self):
        c = copy.deepcopy(CERTS[6])
        c["xml"] = c["xml"].replace("</section>", "<p>added</p></section>", 1)
        self.assertIn("text nodes", run(c).reason)

    def test_dropped_text_node_fails(self):
        c = copy.deepcopy(CERTS[6])
        c["spans"].pop()
        self.assertFalse(run(c).ok)

    def test_not_well_formed_fails(self):
        c = copy.deepcopy(CERTS[6])
        c["xml"] = c["xml"].replace("</section>", "", 1)
        self.assertIn("not well formed", run(c).reason)

    def test_forbidden_character_reference_fails(self):
        self.assertFalse(check("a", "<p>&#1;</p>", [[[0, 1]]], []).ok)


class Offsets(unittest.TestCase):
    def test_astral_character_is_two_code_units(self):
        self.assertTrue(check("\U0001d504", "<p>\U0001d504</p>", [[[0, 2]]], []).ok)
        self.assertFalse(check("\U0001d504", "<p>\U0001d504</p>", [[[0, 1]]], [[1, 2]]).ok)

    def test_entity_is_one_character(self):
        self.assertTrue(check("a&b", "<p>a&amp;b</p>", [[[0, 3]]], []).ok)

    def test_escape_backslash_is_a_token_inside_a_text_node(self):
        self.assertTrue(check("a\\*b", "<p>a*b</p>", [[[0, 1], [2, 4]]], [[1, 2]]).ok)

    def test_cdata_section_is_a_text_node_of_its_own(self):
        self.assertEqual(text_nodes("<p>a<![CDATA[b]]>c</p>"), ["a", "b", "c"])

    def test_whitespace_between_sections_is_not_a_text_node(self):
        self.assertEqual(text_nodes("<s>a</s>\n<s>b</s>"), ["a", "b"])
        self.assertEqual(text_nodes("<s>a</s>x<s>b</s>"), ["a", "x", "b"])


class TextStream(unittest.TestCase):
    def test_editor_output_keeps_the_source_text(self):
        for c in CERTS:
            if c["unsupported"]:
                continue
            with self.subTest(c["id"]):
                r = compare(c["source"], f"<x>{c['xml']}</x>")
                self.assertTrue(r["streamWords"] and r["wholeGlyphs"], r)

    def test_a_changed_word_is_found(self):
        c = next(c for c in CERTS if not c["unsupported"] and "States" in c["xml"])
        r = compare(c["source"], "<x>" + c["xml"].replace("States", "Stotes", 1) + "</x>")
        self.assertFalse(r["wholeGlyphs"])


if __name__ == "__main__":
    unittest.main()
