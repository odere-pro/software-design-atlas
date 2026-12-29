import { REPO_BLOB } from '../site/site-output.js';

const KEPT = /^(?:[a-z][a-z0-9+.-]*:|\/|#)/i;

export function normalizePath(reldir: string, p: string): string {
  const stack: string[] = [];
  for (const part of `${reldir}/${p}`.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

export function rewriteTarget(target: string, reldir: string, routes: ReadonlyMap<string, string>): string {
  if (target === '' || KEPT.test(target)) return target;
  const hash = target.indexOf('#');
  const frag = hash >= 0 ? target.slice(hash) : '';
  const repoPath = normalizePath(reldir, hash >= 0 ? target.slice(0, hash) : target);
  const route = routes.get(repoPath);
  return route !== undefined ? `${route}${frag}` : `${REPO_BLOB}/${repoPath}${frag}`;
}
