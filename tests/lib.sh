#!/usr/bin/env bash

KB_TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
KB_REPO_ROOT="$(cd "$KB_TESTS_DIR/.." && pwd -P)"

TESTS_RUN=0
TESTS_FAILED=0
SANDBOXES=""
SANDBOX=""
STATUS=0
OUTPUT=""
STDOUT=""
STDERR=""

if [ -n "${KB_TEST_BASH:-}" ]; then
  case "$KB_TEST_BASH" in
    /*) : ;;
    *)
      echo "  FAIL harness: KB_TEST_BASH must be an absolute path (got '$KB_TEST_BASH')" >&2
      exit 2
      ;;
  esac
  if [ ! -x "$KB_TEST_BASH" ]; then
    echo "  FAIL harness: KB_TEST_BASH is not an executable: $KB_TEST_BASH" >&2
    exit 2
  fi
  if [ -z "${KB_TEST_BASH_SHIM:-}" ]; then
    KB_TEST_BASH_SHIM="$(cd "$(mktemp -d)" && pwd -P)"
    SANDBOXES="$SANDBOXES $KB_TEST_BASH_SHIM"
    export KB_TEST_BASH_SHIM
  fi
  ln -sfn "$KB_TEST_BASH" "$KB_TEST_BASH_SHIM/bash"
  case ":$PATH:" in
    *":$KB_TEST_BASH_SHIM:"*) : ;;
    *) PATH="$KB_TEST_BASH_SHIM:$PATH" ;;
  esac
  export PATH KB_TEST_BASH
fi

KB_ORIG_PATH="$PATH"

KB_BASH="${KB_TEST_BASH:-bash}"

_pass() {
  TESTS_RUN=$((TESTS_RUN + 1))
  echo "  ok   $1"
}

_where() {
  local i=1 at=""
  while [ "$i" -lt "${#BASH_SOURCE[@]}" ]; do
    case "${BASH_SOURCE[$i]}" in
      */lib.sh) : ;;
      *) at="${BASH_SOURCE[$i]#"$KB_REPO_ROOT"/}:${BASH_LINENO[$((i - 1))]}" ;;
    esac
    i=$((i + 1))
  done
  printf '%s' "${at:-unknown}"
}

_excerpt() {
  local max lines half
  max="${KB_TEST_CONTEXT:-20}"
  lines="$(printf '%s\n' "$1" | wc -l | tr -d ' ')"
  if [ "$lines" -le "$max" ]; then printf '%s' "$1"; return 0; fi
  half=$((max / 2))
  printf '%s\n… %s more line(s) …\n%s' \
    "$(printf '%s\n' "$1" | head -n "$half")" \
    "$((lines - 2 * half))" \
    "$(printf '%s\n' "$1" | tail -n "$half")"
}

_fail() {
  local label="$1"; shift
  TESTS_RUN=$((TESTS_RUN + 1))
  TESTS_FAILED=$((TESTS_FAILED + 1))
  echo "  FAIL $label" >&2
  echo "       at $(_where)" >&2
  while [ $# -gt 0 ]; do
    printf '%s\n' "$1" | while IFS= read -r _line; do echo "       $_line" >&2; done
    shift
  done
}

_finish() {
  local rc=$?
  if [ "${KB_TEST_KEEP:-0}" != "1" ]; then
    for d in $SANDBOXES; do
      case "$d" in /*) rm -rf "$d" ;; esac
    done
  fi
  if [ "$rc" -ne 0 ] && [ "$TESTS_FAILED" -eq 0 ]; then
    echo "  FAIL harness: the test file exited $rc before finishing" >&2
    TESTS_FAILED=1
  fi
  if [ "$rc" -eq 0 ] && [ "$TESTS_RUN" -eq 0 ]; then
    echo "  FAIL harness: the file ran no assertions" >&2
    TESTS_FAILED=1
  fi
  if [ "$TESTS_FAILED" -gt 0 ]; then
    echo "  — $TESTS_FAILED of $TESTS_RUN assertion(s) failed" >&2
    exit 1
  fi
  echo "  — $TESTS_RUN assertion(s) passed"
  exit 0
}
trap _finish EXIT

assert_equal() {
  if [ "$1" = "$2" ]; then _pass "$3"; else _fail "$3" "expected: $1" "actual:   $2"; fi
  return 0
}

assert_contains() {
  case "$1" in
    *"$2"*) _pass "$3" ;;
    *) _fail "$3" "expected to contain: $2" "actual:" "$(_excerpt "$1")" ;;
  esac
  return 0
}

assert_not_contains() {
  case "$1" in
    *"$2"*) _fail "$3" "expected NOT to contain: $2" "actual:" "$(_excerpt "$1")" ;;
    *) _pass "$3" ;;
  esac
  return 0
}

assert_matches() {
  if printf '%s' "$1" | grep -Eq "$2"; then
    _pass "$3"
  else
    _fail "$3" "expected to match: $2" "actual:" "$(_excerpt "$1")"
  fi
  return 0
}

assert_exit() {
  assert_equal "$1" "$STATUS" "$2"
}

assert_file() {
  if [ -f "$1" ]; then _pass "$2"; else _fail "$2" "no such file: $1"; fi
  return 0
}

assert_executable() {
  if [ -x "$1" ]; then _pass "$2"; else _fail "$2" "not executable: $1"; fi
  return 0
}

_output_is() {
  local filter="$1"
  shift
  printf '%s' "$OUTPUT" | jq -e -s "length == 1 and (.[0] | type == \"object\") and (.[0] | $filter)" "$@" >/dev/null 2>&1
}

assert_hook_denied() {
  assert_exit 0 "$1: exits 0 — a deny is a decision, not a failure"
  if _output_is '.hookSpecificOutput.hookEventName == "PreToolUse" and .hookSpecificOutput.permissionDecision == "deny"'; then
    _pass "$1: one PreToolUse deny object"
  else
    _fail "$1: one PreToolUse deny object" "actual:" "$(_excerpt "$OUTPUT")"
  fi
  if [ $# -ge 2 ]; then
    if _output_is '(.hookSpecificOutput.permissionDecisionReason | type == "string") and (.hookSpecificOutput.permissionDecisionReason | contains($n))' --arg n "$2"; then
      _pass "$1: says what to run instead"
    else
      _fail "$1: says what to run instead" "expected permissionDecisionReason to contain: $2" "actual:" "$(_excerpt "$OUTPUT")"
    fi
  fi
  return 0
}

assert_hook_advises() {
  assert_exit 0 "$1: exits 0 — an advisory is not a failure"
  if _output_is '.hookSpecificOutput.hookEventName == "PostToolUse" and (.hookSpecificOutput.additionalContext | type == "string") and (.systemMessage | type == "string")'; then
    _pass "$1: one PostToolUse note, for the session and the person"
  else
    _fail "$1: one PostToolUse note, for the session and the person" "actual:" "$(_excerpt "$OUTPUT")"
  fi
  if _output_is '.hookSpecificOutput.additionalContext | contains($n)' --arg n "$2"; then
    _pass "$1: says what to do about it"
  else
    _fail "$1: says what to do about it" "expected additionalContext to contain: $2" "actual:" "$(_excerpt "$OUTPUT")"
  fi
  if _output_is '.hookSpecificOutput.additionalContext == .systemMessage'; then
    _pass "$1: the session and the person read the same note"
  else
    _fail "$1: the session and the person read the same note" "actual:" "$(_excerpt "$OUTPUT")"
  fi
  assert_not_contains "$OUTPUT" '"decision"' "$1: never blocks"
  return 0
}

assert_hook_silent() {
  assert_exit 0 "$1: exits 0"
  assert_equal "" "$OUTPUT" "$1: says nothing"
  return 0
}

capture() {
  OUTPUT="$("$@" 2>&1)"
  STATUS=$?
  return 0
}

capture_split() {
  local t
  t="$(mktemp -d)"
  "$@" >"$t/out" 2>"$t/err"
  STATUS=$?
  STDOUT="$(cat "$t/out")"
  STDERR="$(cat "$t/err")"
  rm -rf "$t"
  return 0
}

run_hook() {
  OUTPUT="$(printf '%s' "$2" | "$KB_BASH" "$1" 2>/dev/null)"
  STATUS=$?
  return 0
}

bash_payload() {
  jq -nc --arg c "$1" '{
    session_id: "kb-tests", cwd: ".", hook_event_name: "PreToolUse",
    tool_name: "Bash", tool_input: { command: $c }
  }'
}

edit_payload() {
  jq -nc --arg f "$1" '{
    session_id: "kb-tests", hook_event_name: "PostToolUse",
    tool_name: "Edit", tool_input: { file_path: $f }
  }'
}

tree_digest() {
  find "$1" -type f -not -path '*/.git/*' -exec shasum {} + 2>/dev/null | sort
}

register_tmp() {
  case "${1:-}" in
    /*) SANDBOXES="$SANDBOXES $1" ;;
    *)
      echo "  FAIL harness: register_tmp needs an absolute path (got '${1:-}')" >&2
      TESTS_FAILED=$((TESTS_FAILED + 1))
      ;;
  esac
  return 0
}

make_sandbox() {
  local d
  d="$(cd "$(mktemp -d)" && pwd -P)"
  SANDBOXES="$SANDBOXES $d"
  SANDBOX="$d"
  unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
  HOME="$d/home"; export HOME
  PROJECT="$d/project"; export PROJECT
  mkdir -p "$HOME/.claude" "$PROJECT/.claude"
  CLAUDE_PROJECT_DIR="$PROJECT"; export CLAUDE_PROJECT_DIR
  cd "$PROJECT" || exit 1
  git init -q -b main .
  git config user.email "tests@kb.invalid"
  git config user.name "kb tests"
  return 0
}

link_repo() {
  local n
  for n in "$@"; do
    mkdir -p "$(dirname "$PROJECT/$n")"
    ln -sfn "$KB_REPO_ROOT/$n" "$PROJECT/$n"
  done
  return 0
}

KB_TEST_TOOLS="awk basename cat cut dirname env find grep head jq ls mkdir mktemp printf \
pwd readlink rm sed sh shasum sort tail tr wc git bash"

KB_PATH_BEFORE_HIDE=""
KB_PATH_HIDDEN=0

path_without() {
  local hide=" $* " dir="$SANDBOX/nopath" t p
  if [ "$KB_PATH_HIDDEN" -eq 0 ]; then
    KB_PATH_BEFORE_HIDE="$PATH"
    KB_PATH_HIDDEN=1
  fi
  PATH="$KB_ORIG_PATH" rm -rf "$dir"
  PATH="$KB_ORIG_PATH" mkdir -p "$dir"
  for t in $KB_TEST_TOOLS; do
    case "$hide" in *" $t "*) continue ;; esac
    p="$(PATH="$KB_ORIG_PATH" command -v "$t" 2>/dev/null || true)"
    case "$p" in /*) PATH="$KB_ORIG_PATH" ln -sf "$p" "$dir/$t" ;; esac
  done
  PATH="$dir"; export PATH
  return 0
}

path_restore() {
  [ "$KB_PATH_HIDDEN" -eq 1 ] || return 0
  PATH="$KB_PATH_BEFORE_HIDE"; export PATH
  KB_PATH_HIDDEN=0
  return 0
}
