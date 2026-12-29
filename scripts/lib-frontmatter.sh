#!/usr/bin/env bash

KB_FM_AWK='
function scan_quoted(s, i,    q, j, c, d, out, n) {
  q = substr(s, i, 1); n = length(s); out = ""; j = i + 1
  while (j <= n) {
    c = substr(s, j, 1)
    if (q == "\"" && c == "\\") {
      d = substr(s, j + 1, 1)
      if (d == "\"" || d == "\\") { out = out d; j += 2; continue }
      out = out c; j++; continue
    }
    if (c == q) {
      if (q == "\047" && substr(s, j + 1, 1) == "\047") { out = out "\047"; j += 2; continue }
      SCAN_OUT = out; return j
    }
    out = out c; j++
  }
  return 0
}
function rtrim(s) { sub(/[ \t]+$/, "", s); return s }
function unquote(v,    t, c, e) {
  t = rtrim(v); c = substr(t, 1, 1)
  if (c == "\"" || c == "\047") {
    e = scan_quoted(t, 1)
    if (e > 0 && e == length(t)) return SCAN_OUT
  }
  return v
}
function split_list(key, s,    n, i, c, e, cnt, start, item, k) {
  n = length(s); i = 1; cnt = 0
  while (1) {
    while (i <= n && (substr(s, i, 1) == " " || substr(s, i, 1) == "\t")) i++
    if (i > n) break
    c = substr(s, i, 1)
    if (c == "\"" || c == "\047") {
      e = scan_quoted(s, i)
      if (e == 0) return 0
      item = SCAN_OUT; i = e + 1
      while (i <= n && (substr(s, i, 1) == " " || substr(s, i, 1) == "\t")) i++
      if (i <= n && substr(s, i, 1) != ",") return 0
      ITEMS[++cnt] = item
      i++
      continue
    }
    start = i
    while (i <= n && substr(s, i, 1) != ",") i++
    item = rtrim(substr(s, start, i - start))
    if (item != "") ITEMS[++cnt] = item
    i++
  }
  print "B\t" key
  for (k = 1; k <= cnt; k++) print "L\t" key "\t" ITEMS[k]
  return 1
}
function emit(key, val,    t) {
  if (value_only) { print (mode == "raw" ? val : unquote(val)); return }
  if (mode == "raw") { print "S\t" key "\t" val; return }
  t = rtrim(val)
  if (mode == "lists" && t ~ /^\[.*\]$/) {
    if (split_list(key, substr(t, 2, length(t) - 2))) return
  }
  print "S\t" key "\t" unquote(val)
}
{
  path = $0
  if (!value_only) print "P\t" path
  n = 0; split("", seen)
  while ((getline line < path) > 0) {
    n++
    sub(/\r$/, "", line)
    if (n == 1) { if (line !~ /^---[[:space:]]*$/) break; continue }
    if (line ~ /^---[[:space:]]*$/) break
    if (match(line, /^[A-Za-z_][A-Za-z0-9_-]*:/)) {
      key = substr(line, 1, RLENGTH - 1)
      if (key in seen) continue
      seen[key] = 1
      if (want != "" && index(" " want " ", " " key " ") == 0) continue
      val = substr(line, RLENGTH + 1)
      sub(/^[ \t]+/, "", val)
      emit(key, val)
      if (value_only) break
    }
  }
  close(path)
}
'

kb_fm_field() {
  printf '%s\n' "$1" | awk -v mode=default -v want="$2" -v value_only=1 "$KB_FM_AWK"
}

kb_fm_desc() {
  kb_fm_field "$1" description
}

kb_fm_json() {
  local mode="$1" single="$2" want="$3"
  shift 3
  printf '%s\n' "$@" |
    awk -v mode="$mode" -v want="$want" -v value_only=0 "$KB_FM_AWK" |
    jq -R -n --arg single "$single" '
      reduce (inputs | split("\t")) as $r ({o: {}, p: null};
        ($r[0]) as $t
        | if $t == "P" then (.p = ($r[1:] | join("\t"))) | setpath(["o", .p]; {})
          elif $t == "S" then setpath(["o", .p, $r[1]]; $r[2:] | join("\t"))
          elif $t == "B" then setpath(["o", .p, $r[1]]; [])
          elif $t == "L" then setpath(["o", .p, $r[1]]; getpath(["o", .p, $r[1]]) + [$r[2:] | join("\t")])
          else . end)
      | .o
      | if $single == "" then . else (.[$single] // {}) end'
}
