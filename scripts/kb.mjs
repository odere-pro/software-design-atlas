#!/usr/bin/env node
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const API = join(ROOT, "node_modules", "tsx", "dist", "esm", "api", "index.mjs");

if (!existsSync(API)) {
  process.stderr.write("kb.mjs: the tools workspace is not installed — run: make install\n");
  process.exit(2);
}

const { register } = await import(pathToFileURL(API).href);
register();
const { main } = await import(pathToFileURL(join(ROOT, "tools", "src", "kb", "cli.ts")).href);
main(import.meta.url, process.argv);
