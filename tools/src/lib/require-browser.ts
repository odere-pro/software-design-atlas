export const REQUIRE_BROWSER = 'KB_REQUIRE_BROWSER';

export function browserRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[REQUIRE_BROWSER] === '1';
}
