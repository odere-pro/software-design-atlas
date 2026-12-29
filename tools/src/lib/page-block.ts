export const LEVELS = ['beginner', 'intermediate', 'advanced'] as const;

export const STATUSES = ['draft', 'stable', 'deprecated'] as const;

export const REQUIRED = ['title', 'description', 'area', 'owner', 'tags', 'status'] as const;
export type RequiredKey = (typeof REQUIRED)[number];

export const OPTIONAL = ['source'] as const;

export const KB_KEYS = ['aliases', 'solves', 'asks', 'favourite'] as const;

export const PAGE_KEYS: readonly string[] = [...REQUIRED, ...OPTIONAL, ...KB_KEYS];

export const EXERCISE_KEYS = ['description', 'area', 'type', 'level', 'tags', 'related'] as const;
export const EXERCISE_TYPES = ['exercise', 'index'] as const;

export const DESCRIPTION_MAX = 160;

export function descriptionProblem(raw: string): string | null {
  if (/^[>|]/.test(raw)) return 'description is a block scalar — write it as one plain line so its length means something';
  const quoted = raw.length > 1 && ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")));
  const length = [...(quoted ? raw.slice(1, -1) : raw)].length;
  return length > DESCRIPTION_MAX ? `description is ${String(length)} characters — ${String(DESCRIPTION_MAX)} is where search results cut off` : null;
}
