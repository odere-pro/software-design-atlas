"""Run from the repository root: python3 .claude/skills/kb-capability-blocks/scripts/test_fix_page.py"""
import os, sys, unittest

sys.dont_write_bytecode = True

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fix_page as f

PAGE = """---
title: T
solves: [a, b, c]
---

# T

Intro line.

## The capabilities
<!--meta block=capabilities-->

- **One** — text

## What each cloud calls it
<!--meta block=mapping-->

| Capability | AWS |
| --- | --- |
| Queue | SQS |
| Topic | SNS |

## Related
<!--meta block=relationships-->

<!-- relationships:start -->
- [X](x.md) — a note
<!-- relationships:end -->
"""


class Reads(unittest.TestCase):
    def test_each_line_has_its_block(self):
        got = {line: (block, gen) for _, block, gen, line in f.lines_with_block(PAGE)}
        self.assertEqual(got["title: T"], ("frontmatter", False))
        self.assertEqual(got["Intro line."], ("intro", False))
        self.assertEqual(got["- **One** — text"], ("capabilities", False))
        self.assertEqual(got["- [X](x.md) — a note"], ("relationships", True))

    def test_mapping_labels_leave_out_the_header(self):
        self.assertEqual(f.mapping_labels(PAGE), ["Queue", "Topic"])

    def test_every_cited_row_of_every_page_has_its_label(self):
        for name in sorted(os.listdir("docs/capabilities")):
            pid = name[:-3]
            labels = f.mapping_labels(f.read(f.page_path(pid)))
            for r, side, *_ in f.relation_notes(pid):
                cited, label = r.get(f"maps_{side}"), r.get(f"maps_label_{side}")
                if cited and label and cited.startswith("mapping-row-"):
                    self.assertEqual(labels[int(cited.rsplit("-", 1)[1]) - 1], label, f"{pid} {cited}")


if __name__ == "__main__":
    unittest.main()
