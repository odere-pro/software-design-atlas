import fs from 'node:fs';
import path from 'node:path';

export const ASSET = /^(?:_astro\/[\w.-]+\.(?:js|css)|diagrams\/diagram-[0-9a-f]+\.css)$/;

const NAMED = /["'`(](?:\.\/|\/[^"'`()\s]*\/)?([\w.-]+\.(?:js|css))["'`)]/g;

export function shippedAssets(dist: string): string[] {
  return ['_astro', 'diagrams']
    .filter((folder) => fs.existsSync(path.join(dist, folder)))
    .flatMap((folder) => fs.readdirSync(path.join(dist, folder)).map((name) => `${folder}/${name}`))
    .filter((file) => ASSET.test(file))
    .sort();
}

export function pageAssets(html: string, base: string): string[] {
  return [...html.matchAll(/\s(?:src|href)="([^"]*)"/g)]
    .map((m) => m[1] as string)
    .filter((address) => address.startsWith(base))
    .map((address) => address.slice(base.length))
    .filter((file) => ASSET.test(file));
}

export function reachable(dist: string, from: Iterable<string>): Set<string> {
  const seen = new Set<string>();
  const waiting = [...from];
  for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
    const abs = path.join(dist, file);
    if (seen.has(file) || !fs.existsSync(abs)) continue;
    seen.add(file);
    const folder = path.posix.dirname(file);
    for (const m of fs.readFileSync(abs, 'utf8').matchAll(NAMED)) waiting.push(`${folder}/${m[1] as string}`);
  }
  return seen;
}

export function pruneAssets(dist: string, used: Iterable<string>): string[] {
  const kept = reachable(dist, used);
  const unused = shippedAssets(dist).filter((file) => !kept.has(file));
  for (const file of unused) fs.rmSync(path.join(dist, file));
  return unused;
}
