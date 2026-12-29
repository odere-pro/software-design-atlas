#!/usr/bin/env python3
"""Find where a line of a theme page lives, and check an edit of the page. It never writes.

  theme_page.py map <id>              each block and tour step: its source, its size, its limit
  theme_page.py where <id> "<words>"  every place that holds these words, with the source to edit
  theme_page.py known <id>            findings of an earlier read whose words are still on the page
  theme_page.py check <id> [<rev>]    limits, long sentences and validate, then each changed
                                      paragraph with its neighbours (base <rev>, default HEAD)

Run it from the root of the repository. Exit 0 clean, 1 findings, 2 misuse.
"""
import glob, json, os, re, subprocess, sys

LP, REL = 'docs/data/learning-paths.json', 'docs/data/relations.json'
WORDS = 25
norm = lambda s: re.sub(r'\s+', ' ', re.sub(r'\[([^\]]+)\]\([^)]*\)', r'\1', s)).replace('**', '').replace('`', '').strip().lower()
count = lambda s: len(re.findall(r'\S+', re.sub(r'\[([^\]]+)\]\([^)]*\)', r'\1', s)))
load = lambda p: json.load(open(p, encoding='utf-8'))
sh = lambda *a: subprocess.run(a, capture_output=True, text=True)


def parse(text):
    """The blocks of a page as [name, first line, lines]; what is above the first block is `head`."""
    out, ls = [['head', 1, []]], text.split('\n')
    for n, line in enumerate(ls, 1):
        nxt = ls[n] if n < len(ls) else ''
        m = re.match(r'<!--meta block=([a-z]+)', nxt)
        if line.startswith('## ') and m:
            out.append([m[1], n, []])
        out[-1][2].append(line)
    return out


def stages(i, lp):
    p = next((p for p in lp['profiles'] if p['id'] == i), None)
    return [(r, lp['notes'].get(r, {}).get(i, {})) for r in (p or {}).get('stages', [])]


def runs_as(blocks):
    """The generated "Runs as" line of each tour step, by member id."""
    out, cur = {}, None
    for line in next((b[2] for b in blocks if b[0] == 'tour'), []):
        m = re.search(r'\{#tour-([a-z0-9-]+)\}', line)
        cur = m[1] if m else cur
        if line.startswith('**Runs as:**') and cur:
            out[cur] = line[12:].strip()
    return out


def edges(i):
    rel = load(REL)['relations']
    return [(n, e) for n, e in enumerate(rel) if i in (e.get('a'), e.get('b'))]


slug = lambda route: os.path.basename(route)[:-5]


def cmd_map(i, path, text):
    lp = load(LP)
    for name, first, ls in parse(text):
        src = {'tour': f'GENERATED from {LP}', 'relationships': f'GENERATED from {REL}'}.get(name, f'{path}:{first}')
        print(f'{name:14} {count(" ".join(ls)):5} words   {src}')
    print('\nTour steps: edit notes["<route>"]["%s"].tour in %s' % (i, LP))
    names = runs_as(parse(text))
    for r, note in stages(i, lp):
        print(f'  {r}\n    tour: {count(note.get("tour", ""))} words; Runs as (from the member page, not yours): {names.get(slug(r), "NO LINE")}')
    print(f'\nRelation notes in {REL} that this page shows:')
    for n, e in edges(i):
        side = 'note_a' if e.get('a') == i else 'note_b'
        print(f'  relations[{n}] {e.get("a")} {e.get("verb")} {e.get("b")}: {json.dumps({k: v for k, v in e.items() if k not in ("a", "b", "verb")}, ensure_ascii=False)[:300]}')
    return 0


def cmd_where(i, path, text, words):
    q, hits, lp = norm(words), 0, load(LP)
    def hit(where):
        nonlocal hits
        hits += 1
        print(where)
    for name, first, ls in parse(text):
        if name in ('tour', 'relationships'):
            continue
        for n, line in enumerate(ls, first):
            if q in norm(line):
                hit(f'{path}:{n}  block {name}: edit here')
    for r, note in stages(i, lp):
        for k, v in note.items():
            if isinstance(v, str) and q in norm(v):
                hit(f'{LP}  notes["{r}"]["{i}"].{k}: edit here, then make gen')
    for m, line in runs_as(parse(text)).items():
        if q in norm(line):
            hit(f'the "Runs as" line of step {m}: it comes from the member page. Do not edit; report it')
    for n, e in edges(i):
        for k, v in e.items():
            if isinstance(v, str) and k not in ('a', 'b', 'verb') and q in norm(v):
                hit(f'{REL}  relations[{n}].{k} ({e["a"]} {e["verb"]} {e["b"]}): edit here, then make gen')
    if not hits:
        print('not found: give a shorter run of words, from inside one sentence')
    return 0 if hits else 1


def cmd_known(i, path, text):
    """Earlier reads are candidates, not verdicts: nobody checked most of them."""
    page, n = norm(text) + ' ' + ' '.join(norm(note.get('tour', '')) for _, note in stages(i, load(LP))), 0
    reads = sorted(glob.glob(f'plans/content-review/raw/S/{i}.*.json'))
    if not reads:
        print(f'no earlier read of {i}: this repository does not hold plans/content-review/raw/S')
        return 0
    for f in reads:
        for x in load(f).get('findings', []):
            if x['severity'] == 'LOW' or norm(x['quote']) not in page:
                continue
            n += 1
            print(f'{n}. [{x["severity"]}] {x["dim"]} {x["block"]}: "{x["quote"]}"\n   {x["problem"]}\n')
    print(f'{n} earlier finding(s) with their words still on the page')
    return 0


def figure(block):
    """Findings on each mermaid flowchart (no caption, more than 9 nodes) and warnings (an edge with no label)."""
    out, warn = [], []
    for info, body in re.findall(r'```mermaid([^\n]*)\n(.*?)```', block, re.S):
        if 'caption=' not in info:
            out.append('figure: no caption')
        if not re.match(r'\s*(flowchart|graph)\b', body):
            continue
        nodes, bare = set(), 0
        for line in body.split('\n')[1:]:
            line = re.sub(r'(-->|-\.->|==>)\s+\|', r'\1|', re.sub(r'"[^"]*"', '""', line)).strip()
            if re.match(r'(subgraph|end$|classDef|class|style|linkStyle|direction|click|%%)', line):
                continue
            plain = re.sub(r'\|[^|]*\|', '|', re.sub(r'-- .*? -->', '-->|', line))
            for part in re.split(r'\s*(?:<?-->|---|-\.->|==>|~~~|&)\s*\|?\s*', plain):
                m = re.match(r'([A-Za-z][\w-]*)', part)
                if m:
                    nodes.add(m[1])
            bare += len(re.findall(r'(?:-->|-\.->|==>)(?!\|)', plain))
        if len(nodes) > 9:
            out.append(f'figure: {len(nodes)} nodes, at most 9')
        if bare:
            warn.append(f'figure: {bare} edge(s) with no label')
    return out, warn


def sentences(text):
    text = re.sub(r'\[([^\]]+)\]\([^)]*\)', r'\1', text)
    return [s for s in re.split(r'(?<=[.!?:])\s+(?=[A-Z"])', text) if s]


def cmd_check(i, path, text, rev):
    bad, warn = [], []
    blocks = {b[0]: '\n'.join(b[2]) for b in parse(text)}
    body = lambda name: re.sub(r'^##.*\n<!--.*-->\n', '', blocks.get(name, '')).strip()
    d = count(body('description'))
    if d > 80: bad.append(f'description: {d} words, at most 80')
    paras = [p for p in body('explain').split('\n\n') if p.strip()]
    if paras and not 60 <= count(paras[0]) <= 180: bad.append(f'explain paragraph: {count(paras[0])} words, 60 to 180')
    for p in paras[1:]:
        if p.startswith('**Example.**') and count(p) - 1 > 120: bad.append(f'explain example: {count(p) - 1} words, at most 120')
        for li in p.split('\n') if p.startswith('- ') else []:
            if count(li) - 1 > 25: bad.append(f'explain cost: {count(li) - 1} words, at most 25: {li[:60]}')
    for name in ('tradespace', 'architecture'):
        f = figure(blocks.get(name, ''))
        bad += f[0]; warn += f[1]
    r = sh('node', '.claude/skills/kb-ste/ste.mjs', i, '--limit', str(WORDS), '--kinds', 'sentence-length,contraction,latin-abbreviation,undefined-abbreviation')
    bad += ['english: ' + l for l in r.stdout.splitlines() if l.startswith('docs/')]
    for route, note in stages(i, load(LP)):
        for s in sentences(note.get('tour', '')):
            if count(s) > WORDS: warn.append(f'tour {slug(route)}: {count(s)} words: {s[:70]}')
    v = sh('node', 'scripts/kb.mjs', 'validate', i)
    if v.returncode: bad.append('validate:\n' + (v.stdout + v.stderr).strip())
    old = sh('git', 'show', f'{rev}:{path}').stdout
    was, now = set(old.split('\n\n')), text.split('\n\n')
    n = 0
    for k, p in enumerate(now):
        if p in was: continue
        n += 1
        print(f'--- changed {n}\n  before it: …{now[k - 1][-200:]}\n{p}\n  after it:  {(now + [""])[k + 1][:200]}…\n')
    if old and count(text) > 1.05 * count(old): bad.append(f'growth: {count(text) / count(old) - 1:.1%}, at most 5%: cut words in the blocks you changed')
    rows = len([l for l in body('decide').split('\n') if l.startswith('|')]) - 2
    if rows > 12: warn.append(f'decide: {rows} rows; a reader scans about 11')
    print(f'{n} changed paragraphs against {rev}; words {count(old)} -> {count(text)}')
    for w in warn: print('WARN', w)
    for b in bad: print('FAIL', b)
    print('clean' if not bad else f'{len(bad)} to fix')
    return 1 if bad else 0


def main(a):
    if len(a) < 2 or a[0] not in ('map', 'where', 'known', 'check') or (a[0] == 'where' and len(a) < 3):
        print(__doc__); return 2
    path = f'docs/themes/{a[1]}.md'
    if not os.path.exists(path):
        print(f'{path}: no such theme page; run from the repository root'); return 2
    text = open(path, encoding='utf-8').read()
    if a[0] == 'map': return cmd_map(a[1], path, text)
    if a[0] == 'known': return cmd_known(a[1], path, text)
    if a[0] == 'where': return cmd_where(a[1], path, text, ' '.join(a[2:]))
    return cmd_check(a[1], path, text, a[2] if len(a) > 2 else 'HEAD')


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
