import type { JsonSchema } from './json-schema.js';

export interface OrderSchema {
  readonly $ref?: string;
  readonly $defs?: Readonly<Record<string, OrderSchema>>;
  readonly anyOf?: readonly OrderSchema[];
  readonly oneOf?: readonly OrderSchema[];
  readonly items?: OrderSchema;
  readonly properties?: Readonly<Record<string, OrderSchema>>;
  readonly additionalProperties?: OrderSchema | boolean;
  readonly const?: unknown;
}

export type Definitions = Readonly<Record<string, OrderSchema>>;

const LOCAL = '#/$defs/';

const placeOf = (at: string): string => (at === '' ? '/' : at);

const KEYS_SHOWN = 4;

const keysFrom = (keys: readonly string[], from: number): string =>
  `${keys.slice(from, from + KEYS_SHOWN).join(', ')}${keys.length > from + KEYS_SHOWN ? ', …' : ''}`;

const segment = (name: string): string => `/${name.replace(/~/g, '~0').replace(/\//g, '~1')}`;

export function keyOrderProblems(value: unknown, node: OrderSchema, defs: Definitions, at = ''): string[] {
  const named = (n: OrderSchema): OrderSchema | undefined => {
    if (n.$ref === undefined) return n;
    const name = n.$ref.slice(LOCAL.length);
    return n.$ref.startsWith(LOCAL) && Object.hasOwn(defs, name) ? defs[name] : undefined;
  };
  const schema = named(node);
  if (schema === undefined) return [`${placeOf(at)}: the schema refers to "${node.$ref as string}", which is no definition of its own file`];
  if (schema.oneOf !== undefined) {
    const type = typeof value === 'object' && value !== null ? (value as { type?: unknown }).type : undefined;
    const branch = schema.oneOf.find((b) => named(b)?.properties?.['type']?.const === type) ?? schema.oneOf.find((b) => named(b)?.oneOf !== undefined);
    return branch === undefined ? [] : keyOrderProblems(value, branch, defs, at);
  }
  if (schema.anyOf !== undefined) {
    const tries = schema.anyOf.map((branch) => keyOrderProblems(value, branch, defs, at));
    return tries.some((t) => t.length === 0) ? [] : (tries[0] as string[]);
  }
  if (Array.isArray(value)) {
    const item = schema.items;
    return item === undefined ? [] : value.flatMap((v: unknown, i) => keyOrderProblems(v, item, defs, `${at}/${String(i)}`));
  }
  if (typeof value !== 'object' || value === null) return [];
  const properties = schema.properties ?? {};
  const listed = Object.keys(properties);
  const printed = Object.keys(value).filter((k) => listed.includes(k));
  const expected = listed.filter((k) => Object.hasOwn(value, k));
  const first = printed.findIndex((key, i) => key !== expected[i]);
  const problems = first < 0 ? [] : [`${placeOf(at)}: from key ${String(first + 1)} printed ${keysFrom(printed, first)} where the schema lists ${keysFrom(expected, first)}`];
  const each = typeof schema.additionalProperties === 'object' ? schema.additionalProperties : undefined;
  for (const [key, child] of Object.entries(value)) {
    const sub = Object.hasOwn(properties, key) ? properties[key] : each;
    if (sub !== undefined) problems.push(...keyOrderProblems(child, sub, defs, `${at}${segment(key)}`));
  }
  return problems;
}

export function keyOrderProblemsOf(schemas: readonly JsonSchema[], id: string, value: unknown): string[] {
  const [url, definition] = id.split(LOCAL) as [string, string | undefined];
  const file = schemas.find((s) => s['$id'] === url) as OrderSchema | undefined;
  if (file === undefined) throw new Error(`no schema with id "${url}" in this set`);
  return keyOrderProblems(value, definition === undefined ? file : { $ref: `${LOCAL}${definition}` }, file.$defs ?? {});
}
