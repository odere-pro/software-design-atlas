export interface Entry {
  readonly id: string;
  readonly route: string;
  readonly title: string;
  readonly description: string;
  readonly status: string;
  readonly topic?: string;
}

export interface Group {
  readonly topic: string | null;
  readonly entries: readonly Entry[];
}

export function groupByTopic(entries: readonly Entry[]): Group[] {
  const sizes = new Map<string, number>();
  for (const { topic } of entries)
    if (topic !== undefined) sizes.set(topic, (sizes.get(topic) ?? 0) + 1);
  const groups = new Map<string | null, Entry[]>();
  for (const entry of entries) {
    const shared = entry.topic !== undefined && (sizes.get(entry.topic) ?? 0) > 1;
    const topic = shared ? (entry.topic ?? null) : null;
    const held = groups.get(topic);
    if (held === undefined) groups.set(topic, [entry]);
    else held.push(entry);
  }
  return [...groups].map(([topic, own]) => ({ topic, entries: own }));
}
