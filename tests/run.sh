#!/usr/bin/env bash
set -uo pipefail
cd "$(git rev-parse --show-toplevel)" || exit 1

usage() {
  cat <<'USAGE'
usage: tests/run.sh [-v] [-j <jobs>] [--pass-with-no-match] [<part of a path>]

Runs each tests/**/*.test.sh in its own process and its own sandbox.

  tests/run.sh              every file
  tests/run.sh guard        only the files whose path contains "guard"
  tests/run.sh -v           print each assertion, not only the failures
  tests/run.sh -j 4         four files at a time; -j 1 runs one after another
  --pass-with-no-match      a filter that matches no file is not a failure

KB_TEST_BASH=/bin/bash runs the suite under that bash.
Exit 0 all passed, 1 a failure or no file, 2 misuse.
USAGE
}

RUNNER="${KB_TEST_BASH:-bash}"
if [ -n "${KB_TEST_BASH:-}" ]; then
  KB_TEST_BASH_SHIM="$(mktemp -d)"; export KB_TEST_BASH_SHIM
  trap 'rm -rf "$KB_TEST_BASH_SHIM"' EXIT
fi

VERBOSE=0
FILTER=""
PASS_WITH_NO_MATCH=0

_cpus() {
  if command -v sysctl >/dev/null 2>&1; then
    sysctl -n hw.ncpu 2>/dev/null && return 0
  fi
  if command -v nproc >/dev/null 2>&1; then
    nproc 2>/dev/null && return 0
  fi
  printf 1
}

JOBS="${KB_TEST_JOBS:-}"
if [ -z "$JOBS" ]; then
  JOBS="$(_cpus | head -n 1 | tr -dc '0-9')"
  [ -n "$JOBS" ] || JOBS=1
  [ "$JOBS" -le 8 ] || JOBS=8
fi
want_jobs=""
for arg in "$@"; do
  if [ -n "$want_jobs" ]; then
    want_jobs=""
    case "$arg" in
      ''|*[!0-9]*) echo "[tests] -j takes a whole number of jobs (got '$arg')" >&2; exit 2 ;;
    esac
    [ "$arg" -ge 1 ] || { echo "[tests] -j takes at least 1 job (got '$arg')" >&2; exit 2; }
    JOBS="$arg"
    continue
  fi
  case "$arg" in
    -v|--verbose) VERBOSE=1 ;;
    --pass-with-no-match) PASS_WITH_NO_MATCH=1 ;;
    -h|--help) usage; exit 0 ;;
    -j) want_jobs=1 ;;
    -j*)
      n="${arg#-j}"
      case "$n" in
        ''|*[!0-9]*) echo "[tests] -j takes a whole number of jobs (got '$n')" >&2; exit 2 ;;
      esac
      [ "$n" -ge 1 ] || { echo "[tests] -j takes at least 1 job (got '$n')" >&2; exit 2; }
      JOBS="$n"
      ;;
    -*) echo "[tests] unknown option: $arg" >&2; usage >&2; exit 2 ;;
    *)
      if [ -n "$FILTER" ]; then
        echo "[tests] one filter at a time (got '$FILTER' and '$arg')" >&2
        exit 2
      fi
      FILTER="$arg"
      ;;
  esac
done
[ -z "$want_jobs" ] || { echo "[tests] -j takes a whole number of jobs (got nothing)" >&2; exit 2; }

[ -f tests/lib.sh ] || { echo "[tests] tests/lib.sh is missing" >&2; exit 1; }

files=""
while IFS= read -r f; do
  [ -n "$f" ] || continue
  if [ -n "$FILTER" ]; then
    case "$f" in *"$FILTER"*) : ;; *) continue ;; esac
  fi
  files="$files $f"
done <<EOF
$(find tests -type f -name '*.test.sh' | sort)
EOF

if [ -z "$files" ]; then
  if [ -n "$FILTER" ]; then
    if [ "$PASS_WITH_NO_MATCH" -eq 1 ]; then
      echo "[tests] no test file matches '$FILTER' — nothing to run"
      exit 0
    fi
    echo "[tests] no test file matches '$FILTER'" >&2
  else
    echo "[tests] no test files found under tests/" >&2
  fi
  exit 1
fi

total=0
failed=0
failed_list=""
started="$SECONDS"

echo "== kb bash test suite (bash $("$RUNNER" -c 'printf %s "$BASH_VERSION"'), $RUNNER), $JOBS at a time =="

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

set -m

_launch() {
  (
    _t0="$SECONDS"
    "$RUNNER" "$2" >"$WORK/$1.out" 2>&1
    _rc=$?
    printf '%s %s' "$_rc" "$((SECONDS - _t0))" >"$WORK/$1.tmp"
    mv "$WORK/$1.tmp" "$WORK/$1.rc"
  ) &
}

_wait_for_slot() {
  while :; do
    _done=0
    for _r in "$WORK"/*.rc; do
      [ -e "$_r" ] && _done=$((_done + 1))
    done
    [ $(($1 - _done)) -lt "$JOBS" ] && return 0
    sleep 0.1
  done
}

launched=0
for f in $files; do
  _wait_for_slot "$launched"
  launched=$((launched + 1))
  _launch "$launched" "$f"
done

index=0
slowest=""
for f in $files; do
  index=$((index + 1))
  total=$((total + 1))
  while [ ! -e "$WORK/$index.rc" ]; do sleep 0.1; done
  read -r rc dt < "$WORK/$index.rc"
  out="$(cat "$WORK/$index.out")"
  slowest="$slowest$dt $f
"
  tally=0
  case "$(printf '%s' "$out" | tail -n 1)" in
    *'assertion(s) passed'*) tally=1 ;;
  esac
  if [ "$rc" -eq 0 ] && [ "$tally" -eq 0 ]; then
    failed=$((failed + 1))
    failed_list="$failed_list $f"
    printf 'FAIL  %-46s (exit 0, no tally: the harness trap was lost, %ss)\n' "$f" "$dt"
    printf '%s\n' "$out" | sed 's/^/      | /'
    echo "      | [tests] the file exited 0 without tests/lib.sh's closing line, so its"
    echo "      | [tests] failure count and sandbox cleanup never ran. Something replaced"
    echo "      | [tests] its EXIT trap; source no script that installs one of its own."
  elif [ "$rc" -eq 0 ]; then
    printf 'PASS  %-46s %s (%ss)\n' "$f" "$(printf '%s' "$out" | tail -n 1 | sed 's/^ *— *//')" "$dt"
    [ "$VERBOSE" -eq 1 ] && printf '%s\n' "$out"
  else
    failed=$((failed + 1))
    failed_list="$failed_list $f"
    printf 'FAIL  %-46s (exit %s, %ss)\n' "$f" "$rc" "$dt"
    printf '%s\n' "$out" | sed 's/^/      | /'
  fi
done
wait

echo "--------------------------------------------------------------"
if [ "$total" -gt 3 ]; then
  echo "[tests] slowest: $(printf '%s' "$slowest" | sort -rn | head -n 3 |
    while read -r d n; do printf '%s (%ss) ' "$n" "$d"; done)"
fi
if [ "$failed" -ne 0 ]; then
  echo "[tests] $failed of $total file(s) FAILED in $((SECONDS - started))s:" >&2
  for f in $failed_list; do echo "  $f" >&2; done
  echo "[tests] re-run one with: ${KB_TEST_BASH:+KB_TEST_BASH=$KB_TEST_BASH }bash tests/run.sh <substring of its path>" >&2
  exit 1
fi
echo "[tests] $total file(s) passed in $((SECONDS - started))s"
