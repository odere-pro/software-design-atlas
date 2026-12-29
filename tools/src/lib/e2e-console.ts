export interface ExpectedConsole {
  readonly name: string;
  readonly match: RegExp;
  readonly flows: readonly string[];
  readonly reason: string;
}

export function judgeConsole(
  title: string,
  messages: readonly string[],
  expected: readonly ExpectedConsole[],
): { unexpected: string[]; missing: string[] } {
  const mine = expected.filter((e) => e.flows.includes(title));
  return {
    unexpected: messages.filter((m) => !mine.some((e) => e.match.test(m))),
    missing: mine.filter((e) => !messages.some((m) => e.match.test(m))).map((e) => e.name),
  };
}
