import fs from 'node:fs';
import path from 'node:path';

import Ajv2020, { type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';

import { isObject } from './data-json.js';

export const DIALECT = 'https://json-schema.org/draft/2020-12/schema';

export const ALLOWED_KEYWORDS: ReadonlySet<string> = new Set([
  '$schema',
  '$id',
  '$ref',
  '$defs',
  '$comment',
  'title',
  'description',
  'type',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'const',
  'pattern',
  'minItems',
  'maxItems',
  'minLength',
  'minimum',
  'oneOf',
  'anyOf',
]);

export type JsonSchema = Readonly<Record<string, unknown>>;

export interface SchemaFinding {
  readonly pointer: string;
  readonly keyword: string;
  readonly message: string;
}

export interface SchemaSet {
  readonly ids: readonly string[];
  validate(id: string, value: unknown): SchemaFinding[];
}

function segment(name: string): string {
  return `/${name.replace(/~/g, '~0').replace(/\//g, '~1')}`;
}

function walk(node: unknown, at: string, visit: (schema: Record<string, unknown>, at: string) => void): void {
  if (!isObject(node)) return;
  visit(node, at);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'properties' || key === '$defs') {
      if (isObject(value)) {
        for (const [name, child] of Object.entries(value)) walk(child, `${at}/${key}${segment(name)}`, visit);
      }
    } else if (key === 'items' || key === 'additionalProperties') {
      walk(value, `${at}/${key}`, visit);
    } else if ((key === 'oneOf' || key === 'anyOf') && Array.isArray(value)) {
      value.forEach((child, i) => walk(child, `${at}/${key}/${String(i)}`, visit));
    }
  }
}

export function keywordProblems(schema: unknown): string[] {
  const problems: string[] = [];
  walk(schema, '', (node, at) => {
    for (const key of Object.keys(node)) {
      if (!ALLOWED_KEYWORDS.has(key)) problems.push(`${at}${segment(key)}: keyword "${key}" is not allowed`);
    }
  });
  return problems;
}

function isObjectSchema(node: Record<string, unknown>): boolean {
  const type = node['type'];
  return 'properties' in node || type === 'object' || (Array.isArray(type) && type.includes('object'));
}

export function closeObjects(schema: JsonSchema): JsonSchema {
  const copy = structuredClone(schema) as Record<string, unknown>;
  walk(copy, '', (node) => {
    if (isObjectSchema(node) && !('additionalProperties' in node)) node['additionalProperties'] = false;
  });
  return copy;
}

function findingOf(error: ErrorObject): SchemaFinding {
  let message = error.message as string;
  if (error.keyword === 'additionalProperties') {
    message = `must NOT have additional property ${JSON.stringify(error.params['additionalProperty'])}`;
  }
  return { pointer: error.instancePath, keyword: error.keyword, message };
}

export function formatFinding(finding: SchemaFinding): string {
  return `${finding.pointer === '' ? '/' : finding.pointer}: ${finding.message} (${finding.keyword})`;
}

export function schemaSet(schemas: readonly JsonSchema[], options: { readonly closed: boolean }): SchemaSet {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const ids: string[] = [];
  schemas.forEach((given, position) => {
    const schema = options.closed ? closeObjects(given) : given;
    const id = schema['$id'];
    if (typeof id !== 'string') throw new Error(`schema ${String(position)} has no "$id"`);
    ids.push(id);
    ajv.addSchema(schema);
  });
  return {
    ids,
    validate(id, value) {
      const check = ajv.getSchema(id) as ValidateFunction | undefined;
      if (check === undefined) throw new Error(`no schema with id "${id}" in this set`);
      return check(value) ? [] : (check.errors as ErrorObject[]).map(findingOf);
    },
  };
}

export function readSchemaDir(dir: string): JsonSchema[] {
  const names = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json') && fs.statSync(path.join(dir, name)).isFile())
    .sort();
  return names.map((name) => {
    const file = path.join(dir, name);
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      throw new Error(`${file}: is not valid JSON — ${(e as Error).message.replace(/\s+/g, ' ')}`);
    }
    if (!isObject(parsed)) throw new Error(`${file}: is not a JSON object`);
    return parsed;
  });
}

export function foreignCheck(schema: JsonSchema): (value: unknown) => SchemaFinding[] {
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false, logger: false });
  const check = ajv.compile(schema);
  return (value) => (check(value) ? [] : (check.errors as ErrorObject[]).map(findingOf));
}
