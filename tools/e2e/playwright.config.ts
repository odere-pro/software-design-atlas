import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from '@playwright/test';

import { publicRoot } from '../src/site/site-output.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const PORT = Number(process.env['KB_E2E_PORT'] ?? 4719);
const BASE = `http://127.0.0.1:${String(PORT)}${publicRoot().pathname}`;

export default defineConfig({
  testDir: HERE,
  testMatch: '*.spec.ts',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: [['list']],
  outputDir: path.join(os.tmpdir(), 'kb-e2e-results'),
  use: {
    browserName: 'chromium',
    headless: true,
    trace: 'off',
    screenshot: 'off',
    baseURL: BASE,
    storageState: { cookies: [], origins: [] },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1600, height: 1000 } } },
    { name: 'tablet', use: { viewport: { width: 800, height: 1024 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  webServer: {
    command: `node_modules/.bin/tsx tools/e2e/serve.ts ${String(PORT)}`,
    cwd: ROOT,
    url: `${BASE}index.html`,
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
