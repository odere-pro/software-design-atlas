#!/usr/bin/env bash
set -euo pipefail

_usage() { echo "usage: fm-json.sh [--raw | --lists] <file> [field ...] | [--raw | --lists] --many <file>..."; }

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"

raw=0
lists=0
many=0
files=()
fields=()
while [ $# -gt 0 ]; do
  case "$1" in
    --raw) raw=1 ;;
    --lists) lists=1 ;;
    --many) many=1 ;;
    -h|--help) _usage; exit 0 ;;
    -*) _usage >&2; exit 2 ;;
    *)
      if [ "$many" -eq 1 ] || [ "${#files[@]}" -eq 0 ]; then
        files+=("$1")
      else
        case "$1" in
          *[!A-Za-z0-9_-]*|"") echo "[fm-json] not a field name: $1" >&2; exit 2 ;;
        esac
        fields+=("$1")
      fi
      ;;
  esac
  shift
done

[ "${#files[@]}" -gt 0 ] || { _usage >&2; exit 2; }
if [ "$raw" -eq 1 ] && [ "$lists" -eq 1 ]; then
  echo "[fm-json] --raw and --lists are two answers to one question; pick one" >&2
  exit 2
fi
command -v jq >/dev/null 2>&1 || { echo "[fm-json] jq required" >&2; exit 2; }
nl='
'
for f in "${files[@]}"; do
  case "$f" in *"$nl"*) echo "[fm-json] a path holding a newline cannot be read: $f" >&2; exit 2 ;; esac
  [ -f "$f" ] && [ -r "$f" ] || { echo "[fm-json] no such readable file: $f" >&2; exit 2; }
done

. "$SCRIPT_DIR/lib-frontmatter.sh"

mode=default
[ "$raw" -eq 1 ] && mode=raw
[ "$lists" -eq 1 ] && mode=lists

if [ "$many" -eq 1 ]; then
  kb_fm_json "$mode" "" "" "${files[@]}"
else
  kb_fm_json "$mode" "${files[0]}" "${fields[*]+${fields[*]}}" "${files[0]}"
fi
