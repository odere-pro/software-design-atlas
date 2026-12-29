/**
 * Hold every action and container image a workflow runs to an immutable pin.
 *
 * A floating tag (`actions/checkout@v4`, `image: ollama/ollama`) is code the
 * tag's owner can change after review, and the release and nightly jobs run
 * with a write token. A full commit SHA, or an image digest, names bytes that
 * cannot move. The comment after a `uses:` pin keeps the version a person
 * would otherwise have to look up.
 *
 *   uses: owner/repo[/path]@<40 hex> # v1.2.3
 *   image: name:tag@sha256:<64 hex>
 *   uses: docker://name:tag@sha256:<64 hex>
 *
 * A local action (`uses: ./path`) is this repo's own code and needs no pin.
 * Workflows are read line by line, never with a YAML parser, as
 * check-gates-sync does.
 *
 * Usage: check-workflow-pins   (takes no arguments)
 */

import fs from 'node:fs';
import path from 'node:path';

import { main, type GateContext, type GateSpec } from '../lib/gate.js';

const DIR = '.github/workflows';
const USES_PIN = /^[\w.-]+\/[\w.-]+(?:\/[\w./-]+)?@[0-9a-f]{40}$/;
const VERSION_COMMENT = /^#\s*v\d[\w.+-]*\s*$/;
const IMAGE_PIN = /^[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/;
const DOCKER_PIN = /^docker:\/\/[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/;

/** A `key: value  # comment` line, the value unquoted. */
function readKey(line: string, key: string): { value: string; comment: string } | null {
  const m = new RegExp(`^\\s*(?:- )?${key}:\\s*(.*?)\\s*$`).exec(line);
  if (m === null) return null;
  const rest = m[1] as string;
  const hash = rest.search(/(^|\s)#/);
  const raw = hash === -1 ? rest : rest.slice(0, hash).trim();
  const comment = hash === -1 ? '' : rest.slice(hash).trim();
  return { value: raw.replace(/^(["'])(.*)\1$/, '$2'), comment };
}

function checkUses(ctx: GateContext, file: string, n: number, value: string, comment: string): void {
  if (value.startsWith('./')) return;
  if (value.startsWith('docker://')) {
    if (!DOCKER_PIN.test(value)) ctx.fail(file, `docker action "${value}" needs a tag and an @sha256 digest`, n);
    return;
  }
  if (!USES_PIN.test(value)) {
    ctx.fail(file, `uses "${value}" is not pinned to a 40-hex commit SHA`, n);
    return;
  }
  if (!VERSION_COMMENT.test(comment)) {
    ctx.fail(file, `uses "${value}" has no "# vX.Y.Z" comment naming the pinned version`, n);
  }
}

export const spec: GateSpec = {
  name: 'workflow-pins',
  usage: 'usage: check-workflow-pins   (takes no arguments: every uses: and image: in .github/workflows must be immutable)',
  run(ctx: GateContext): string {
    const dir = path.join(ctx.root, DIR);
    const files = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml')).sort()
      : [];
    let pins = 0;
    for (const f of files) {
      const rel = `${DIR}/${f}`;
      const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (/^\s*#/.test(line)) return;
        const uses = readKey(line, 'uses');
        if (uses !== null && uses.value !== '') {
          pins += 1;
          checkUses(ctx, rel, i + 1, uses.value, uses.comment);
          return;
        }
        const image = readKey(line, 'image');
        if (image !== null && image.value !== '') {
          pins += 1;
          if (!IMAGE_PIN.test(image.value)) {
            ctx.fail(rel, `image "${image.value}" needs a tag and an @sha256 digest`, i + 1);
          }
        }
      });
    }
    return `[workflow-pins] ${pins} action and image references in ${files.length} workflows are pinned`;
  },
};

main(spec, import.meta.url);
