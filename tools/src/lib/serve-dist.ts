import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

export interface ServedDist {
  readonly address: string;
  readonly close: () => Promise<void>;
}

function fileAt(dist: string, base: string, url: string): string | null {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(url, 'http://localhost').pathname);
  } catch {
    return null;
  }
  if (!pathname.startsWith(base)) return null;
  const file = path.join(dist, pathname.slice(base.length) || 'index.html');
  return file.startsWith(dist + path.sep) && fs.statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
}

export async function serveDist(dist: string, base: string, port = 0): Promise<ServedDist> {
  const server = http.createServer((request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405).end();
      return;
    }
    const found = fileAt(dist, base, request.url ?? '/');
    const file = found ?? path.join(dist, '404.html');
    if (!fs.existsSync(file)) {
      response.writeHead(404, { 'content-type': TYPES['.txt'] }).end('not found');
      return;
    }
    response.writeHead(found === null ? 404 : 200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    });
    if (request.method === 'HEAD') response.end();
    else fs.createReadStream(file).pipe(response);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const { port: open } = server.address() as AddressInfo;
  return {
    address: `http://127.0.0.1:${String(open)}${base}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
