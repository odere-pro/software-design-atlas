import fs from 'node:fs';
import path from 'node:path';

import { readSchemaDir, schemaSet, type SchemaSet } from '../lib/json-schema.js';
import { PUBLIC_ROOT } from '../site/site-output.js';

export const PUBLISHED_ROOT = PUBLIC_ROOT;

export const CONTRACTS = {
  record: 'kb-record/1',
  graph: 'kb-graph/1',
  index: 'kb-index/1',
  cli: 'kb-cli/1',
  rag: 'kb-rag/1',
  mcp: 'kb-mcp/1',
  http: 'kb-http/1',
} as const;

export const SCHEMA_BASES = {
  record: 'kb-record-1',
  graph: 'kb-graph-1',
  index: 'kb-index-1',
  cli: 'kb-cli-1',
  rag: 'kb-rag-1',
  mcp: 'kb-mcp-1',
  http: 'kb-http-1',
} as const;

export function schemaUrl(base: string): string {
  return `${PUBLISHED_ROOT}schema/${base}.json`;
}

function cliDefinition(name: string): string {
  return `${schemaUrl(SCHEMA_BASES.cli)}#/$defs/${name}`;
}

export const CLI_OUTPUT_SCHEMAS: Readonly<Record<string, string>> = {
  find: cliDefinition('find'),
  ls: cliDefinition('ls'),
  get: cliDefinition('get'),
  brief: cliDefinition('brief'),
  related: cliDefinition('related'),
  backlinks: cliDefinition('backlinks'),
  refs: cliDefinition('refs'),
  validate: cliDefinition('validate'),
  record: schemaUrl(SCHEMA_BASES.record),
  graph: schemaUrl(SCHEMA_BASES.graph),
  resolve: cliDefinition('resolve'),
  doc: cliDefinition('doc'),
  reindex: cliDefinition('reindex'),
  spec: cliDefinition('spec'),
};

export const SCHEMA_DIR = 'tools/src/contract/schema';

export function schemaDir(root: string): string {
  return path.join(root, SCHEMA_DIR);
}

export function contractSchemas(root: string, options: { readonly closed: boolean }): SchemaSet {
  const dir = schemaDir(root);
  return schemaSet(fs.existsSync(dir) ? readSchemaDir(dir) : [], options);
}
