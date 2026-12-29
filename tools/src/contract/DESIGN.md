---
description: "The reasons behind the published retrieval contract: names, schema rules, golden copies and surface tests."
tags: [design, tools, contract]
timestamp: 2026-12-29T17:00:00Z
---

# Design of contract

**Bottom line:** A published schema only grows inside its major version. This file gives the reason for each rule that the code and the tests hold.

## The names, `contract.ts`

- One module holds the published root, the contract ids, the schema file names and the schema folder. A name is then edited one time, and a test holds the other files to it.
- The number in a contract id is the major version. A new key stays inside it. A rename, a removal, a changed type or a changed order makes the next number, and the new schema goes beside the old one.
- `PUBLISHED_ROOT` is a fixed value and never reads `SITE_URL`. A fork that deploys to another place still writes records that name the published contract, and each build writes the same bytes.
- The `$id` of a schema is a URL that people pin. A test makes `PUBLISHED_ROOT` and `PUBLIC_ROOT` disagree with an error, so a move of the site is also a decision about the contract.
- The schemas are not in `docs/data/`. The json-sanity gate asks each file there to open with `version`, `updated` and `note`, and a schema document cannot carry that header.
- `CLI_OUTPUT_SCHEMAS` needs an entry for each read command of `kb.mjs`. A read command thus cannot ship without a schema for its output.
- `record` and `graph` print one whole document, so each has its own schema root. The other commands point at a definition of `kb-cli-1.json`.
- `contractSchemas` with `closed` closes each object to keys that the schema does not list. The gates check that form. Without `closed`, the set is the schemas as published.
- A tree with no schema folder gives an empty set. A request for a schema then throws and names the id.

## The growth rule, `evolution.ts`

A schema can gain these things and nothing else:

- a property, at any place among the others
- an entry of `required`, a value of an `enum`, or a definition
- a branch after the last one of a `oneOf` or an `anyOf`
- `null` beside a `type`
- words in a `title`, a `description` or a `$comment`

A schema cannot do these things:

- drop a property, a definition or a union branch, at any depth
- narrow or change a `type`
- drop a value of an `enum`, drop the `enum`, or add an `enum` where any value passed
- drop an entry of `required`
- change, add or drop a keyword of `HELD_KEYWORDS`
- add or drop `items`, `additionalProperties` or a whole union
- change the order of the properties, because the bytes of a record follow that order

The reasons:

- The baseline is a frozen copy in `golden/`, not the git history. The extract that the pre-commit hook checks has no history.
- The guard refuses what it cannot prove. A looser pattern reads the same as a tighter one, so the guard names each change to a pattern.
- If a person decides that such a change is additive, that person deletes the frozen copy and freezes again. The diff then shows what was replaced.
- An edit that lost nothing still fails, with the words `gained only`, until the copy is refreshed. Without that rule, a key added after the last freeze can go away later, and no copy says that it was promised.
- `freezeSchemas` refuses a change that the guard names, so an update never freezes a break by accident. It also does not freeze a schema that does not parse.
- `freezeSchemas` leaves a frozen copy that has no schema file. A person decides to delete one.
- A JSON Pointer writes `~` as `~0` first and `/` as `~1` second (Request for Comments (RFC) 6901).
- V8 quotes the text that does not parse, with its line breaks. `readJson` puts the error on one line.
- Nothing here reads a clock, a random number or the environment.

## The tests

- `contract.test.ts` asks for each schema and for each definition by its id. The request is what compiles it, and a schema compiles only the definitions that it refers to. A definition that nothing uses is then also checked.
- `contract.test.ts` adds the name of the definition to a failure. The text of ajv reads as if the root of the schema were at fault.
- `evolution.test.ts` holds each allowed keyword to a rule, so a new keyword cannot come in without one.
- `mcp-surface.test.ts` compares the live answers with `golden-output/`, byte for byte. Run `KB_GOLDEN=update make tools-test T=mcp-surface` to write that file again. A missing golden file is a failure and never a silent write.
- `golden-output/` is not in `golden/`, because `evolution.ts` reports each file in `golden/` that has no schema.
- The golden output leaves out the hybrid envelope. Its words follow the settings of the hybrid strategy, not the contract. A test checks that envelope against the schema alone.
- `http-surface.test.ts` holds only the HTTP envelope. The answer of each tool belongs to `mcp-surface.test.ts`.
- `surface-parity.test.ts` runs each operation on the command line, over MCP and over HTTP, and compares the parsed JSON. It leaves out `seconds` of a reindex, because a clock writes it.
- A server answers an outline where `kb.mjs` prints a long answer. The parity test passes `full` to the servers to ask for the same bytes.
- The parity test makes a crash with a reindex into a store that is a folder. Its command-line case runs `scripts/kb.mjs` as a process, because the exit code belongs to the process.
- A citation that fits the schema but that `kb.mjs` reads as malformed (exit 2) is a misfit on MCP too.
