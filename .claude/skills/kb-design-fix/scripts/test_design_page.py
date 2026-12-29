#!/usr/bin/env python3
"""Tests of design_page.py: python3 -B .claude/skills/kb-design-fix/scripts/test_design_page.py"""
import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import design_page as d

PAGE = """# T

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Save a file.
2. Read a file within 300&nbsp;ms.

### Non-functional
<!--meta requirement=nfr-->

- **Scale** — 2B files.

## Right-sizing
<!--meta block=sizing-->

- **Reads** — 300 ms a read.

## How the system is built
<!--meta block=architecture-->

- **FR-1** — the store.
"""


class Sums(unittest.TestCase):
    def bad(self, s): return [x[0] for x in d.sums(s)]

    def test_a_right_sum_is_silent(self):
        for s in ("20M × 100 = 2B a day", "2B a day ÷ 86,400 = 23k/s", "100M profiles × 1&nbsp;KB (assumed) = 100&nbsp;GB",
                  "5,700 GB × $0.25 (ddb-gb) = $1,400", "10 cases × 100 ms = 1 s", "4B × 2 × 5% = 400M"):
            self.assertEqual(self.bad(s), [], s)

    def test_a_wrong_sum_is_named(self):
        for s in ("20M × 100 = 3B a day", "1,300 + 75 = 1,600 GB", "100 GB ÷ 20 GB a shard = 7 shards"):
            self.assertEqual(len(self.bad(s)), 1, s)


class Page(unittest.TestCase):
    def test_trace_names_a_requirement_that_no_block_cites(self):
        self.assertEqual(dict(d.trace(PAGE)), {"FR 1": ["architecture"], "FR 2": [], "Scale": []})

    def test_facts_finds_a_figure_in_two_blocks(self):
        self.assertEqual(set(d.facts(PAGE)["300ms"]), {"requirements", "sizing"})


if __name__ == "__main__":
    unittest.main()
