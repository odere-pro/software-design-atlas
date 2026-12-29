import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { serveDist } from '../src/lib/serve-dist.js';
import { publicRoot } from '../src/site/site-output.js';

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port <= 0) {
  process.stderr.write('usage: serve.ts <port>\n');
  process.exit(2);
}

const dist = path.resolve(fileURLToPath(import.meta.url), '../../../site/dist');
await serveDist(dist, publicRoot().pathname, port);
