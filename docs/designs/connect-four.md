---
title: Connect Four
description: "Drop discs into a 7×6 grid and detect four in a row — an object-oriented design about where the game rules, the grid math, and the game's state each belong"
area: designs-foundational
owner: Oleksandr Derechei
tags: [low-level-design, separation-of-concerns, encapsulation, state-management]
status: stable
aliases: []
solves: [I have three boolean status flags and half their combinations are impossible states I keep having to guard against, adding another win direction means editing four nearly identical checker classes that differ by two numbers, "one class knows the grid math, the turn rules and the win detection all at once", I want to bolt on a computer opponent without rewriting the rules of the game, I cannot decide whether win detection belongs on the game controller or on the board]
asks: [How do I model a two-player board game where coloured pieces fall to the lowest free row of a column?, Design a turn-based game where players pick a column and win by lining up four pieces in any direction., How would I write the game where you slide red and yellow counters into an upright frame?, "How do I check horizontal, vertical and diagonal wins from the last dropped piece using direction vectors?"]
---

# Connect Four

Two players alternate dropping discs into a seven-column, six-row grid, and the first to line up four of one colour wins. As a low-level design it is about responsibility: which object enforces the turn, and which owns the grid and its win geometry. It is also about how to model the game's state so an impossible combination cannot be written down.

## Understanding the problem
<!--meta block=description-->

On a turn the current player names a column and the disc falls to the lowest empty row. The game ends when a player connects four in a line, or when the board fills with no winner. One game, two players, 42 cells and one caller at a time give no load or scaling question. The work is object modelling: splitting the rules across classes, and rejecting illegal moves without corrupting state.

## Explained
<!--meta block=explain-->

Split the rules by what they depend on. A Game enforces turns and holds the state. A Board owns the grid and checks for four in a row. A Player is a name and a colour. Choose it when the rules are fixed and the risk is an illegal move. State is one value (in progress, won or draw) instead of separate flags, so contradictory combinations cannot be written (deep dive 1). Win checking is one loop over four direction vectors, because the four directions differ only in two numbers (deep dive 2).

- **Winner beside state.** A separate winner field still allows won-with-no-winner. One method writes both (deep dive 1).
- **Opaque rejection.** A bare false names no reason (see Limitations).
- **Rescanning.** Each move rescans a column and four lines, which is cheap here.

**Example.** Red drops into column 4 and the disc lands in row 2. The Board counts matching discs from that cell along 4 directions, forward and back, with one helper that takes a step such as (1,1). It finds 4 on a diagonal, and the Game sets its state to won and records Red.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Two players alternate dropping discs into a fixed board of 7 columns and 6 rows. A disc lands in the lowest free row of the chosen column. The player with red discs moves first.
2. Detect a win the moment a player connects four discs in a line, vertical, horizontal or either diagonal. Report the winning player by name.
3. Declare a draw when the board fills with no winner. A move that fills the board and wins is a win.
4. Reject an invalid move without changing anything. Invalid is a column outside 0 to 6, a full column, or a move out of turn. Any move after the game has ended is invalid too. The caller sees the rejection.

Out of scope: UI and rendering, concurrent games and callers (one call at a time), saving a game, move history and undo. Also out: configurable board size, naming the reason for a rejection.

### Non-functional (constraints)
<!--meta requirement=nfr-->

- **Legal states only** — exactly 4 state-and-winner pairs are reachable. They are in progress with no winner, draw with no winner, won by player 1, won by player 2.
- **Encapsulation** — a caller changes the game only through one validated move operation, and can read the grid but never write it.
- **Fail closed** — a rejected move changes 0 cells and leaves the turn and the state as they were, in 100% of cases.
- **Evolvability** — undo, a bot opponent and a larger board each touch at most 2 existing classes. Each leaves the order of the move checks unchanged.
- **Move cost** — one move reads at most 34 cells and returns within 1 ms at p99.

## Right-sizing
<!--meta block=sizing-->

**Load.** One game, one caller at a time. A game has at most 42 moves, one per cell.

**Legal states.** Three yes-no flags give 2^3 = 8 combinations, of which 3 are legal and 5 are not. One field with three values has 3 values, all legal. The pair of state and winner (none, player 1 or player 2) has 3 × 3 = 9 values, of which 4 are legal.

**Reads a move.** The column scan reads at most 6 cells. The win check reads the other cells on the four lines through the placed cell. A row has 6 others, a column 5, and each diagonal at most 5, so 6 + 5 + 5 + 5 = 21. The cell that ends a count, empty or of the other colour, is one of those 21. The full-board test reads the top row, 7. The total is 6 + 21 + 7 = 34. At an assumed 100 ns a read that is 3.4 µs, against 1 ms.

**Memory.** 42 cells at 8 bytes are 336 bytes, under 1 KB a game. The game runs in the caller's process: no server to size.

## Core entities
<!--meta block=entities-->

- **Game** — the orchestrator. Holds `board`, `player1`, `player2`, `currentPlayer`, `state` and `winner`. The constructor takes two players of different colours and gives the first turn to the one with red discs.
- **Board** — `grid[row][column]`, 6 rows by 7 columns, row 0 at the bottom, each cell a `DiscColor` or null. It knows nothing about turns or players.
- **Player** — a name and a `DiscColor`, read-only: a [value object](../patterns/ddd/value-object.md).
- **GameState / DiscColor** — two enums. `GameState` is `IN_PROGRESS | WON | DRAW`; `DiscColor` is `RED | YELLOW`.

## The interface
<!--meta block=interface-->

Game is the only class a caller touches, and `makeMove` is its only method that changes state. Columns count 0 to 6 from the left.

```python summary="Pseudocode — the public surface"
class Game:
    Game(player1, player2)         # raises if both players have the same colour
    makeMove(player, column) -> bool
        # false, nothing changed: game not IN_PROGRESS, player is not the current player,
        # column outside 0..6, or column full
    getCurrentPlayer() -> Player
    getGameState()     -> GameState
    getWinner()        -> Player?  # null until the state is WON
    getCell(row, column) -> DiscColor?   # raises for a cell outside the grid

class Board:                        # Game only
    placeDisc(column, color) -> int      # landing row, or -1 if out of range or full
    checkWin(row, column, color) -> bool
    isFull() -> bool
    getCell(row, column) -> DiscColor?
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="Which class owns what? Game owns turns, state and winner; Board owns the grid and its win geometry; Player is data. Board cells hold a DiscColor, not a Player. winner is null until someone wins."
classDiagram
    class Game {
        -Board board
        -Player player1
        -Player player2
        -Player currentPlayer
        -GameState state
        -Player winner
        +makeMove(player, column) bool
        +getCurrentPlayer() Player
        +getGameState() GameState
        +getWinner() Player
        +getCell(row, column) DiscColor
        -finish(winner) void
    }
    class Board {
        -int rows
        -int cols
        -DiscColor[][] grid
        ~placeDisc(column, color) int
        ~checkWin(row, column, color) bool
        ~isFull() bool
        ~getCell(row, column) DiscColor
    }
    class Player {
        -String name
        -DiscColor color
        +getName() String
        +getColor() DiscColor
    }
    class GameState {
        <<enumeration>>
        IN_PROGRESS
        WON
        DRAW
    }
    class DiscColor {
        <<enumeration>>
        RED
        YELLOW
    }
    Game "1" *-- "1" Board : owns
    Game "1" o-- "2" Player : tracks
    Game ..> GameState : holds
    Board ..> DiscColor : stores
    Player ..> DiscColor : has
```

### Components & communication {#architecture-h3-1}

- **Game** — turn, state, winner and the one mutating method. Forced by FR-1, FR-3, FR-4 and NFR-1 to NFR-3. Without it nothing enforces turn order or state.
- **Board** — grid, placement, win and full tests. Forced by FR-1 to FR-3. Split from Game by choice, for one reason to change (deep dive 3).
- **Player** — name and colour. Forced by FR-1 and FR-2: the turn check compares players and the winner is named. Without it neither works.
- **GameState** — three values. Forced by NFR-1; without it contradictory flags are writable.
- **DiscColor** — two values. Forced by FR-1, whose first mover has red discs. Without it cells cannot be told apart.

### Where each requirement lands {#architecture-h3-2}

- FR-1 — `placeDisc` finds the lowest free row (deep dive 3); the constructor gives red the first turn (Core entities).
- FR-2 — `checkWin` from the placed cell, then `finish` records the winner (deep dives 1 and 2).
- FR-3 — `isFull` after a failed win check, `finish(null)` (deep dive 4).
- FR-4 — the ordered checks in `makeMove` (deep dive 4).
- NFR-1 — one enum and the `finish` rule (deep dive 1).
- NFR-2 — Board visible to Game only, `getCell` on Game; in Python by convention only (deep dive 3).
- NFR-3 — every check that can reject runs before the one write (deep dive 4).
- NFR-4 — extensions beside the core (deep dive 5).
- NFR-5 — one helper, 34 reads at most (deep dive 2, Right-sizing).

## Deep dives
<!--meta block=deepdives-->

### 1 · Game state is one enum, finished in one method → NFR: legal states only

**Hold the state as one three-value enum, and write the state and the winner together in one private method, `finish`.** Three flags such as `isOver`, `hasWinner` and `isDraw` allow 5 impossible combinations.

- **One enum (chosen).** The field holds one of 3 real states. This is [keep it simple](../principles/kiss.md) and [making illegal states unrepresentable](../principles/make-illegal-states-unrepresentable.md).
- **`finish` as the only writer (chosen).** The winner stays a separate nullable field, so the type still allows won with no winner. NFR-1 is met by one rule: only `finish(winner)` writes `state` and `winner`, and it sets `WON` with a winner or `DRAW` with none. Undo, when added, needs its own argument value, because null means a draw. For it `finish` sets `IN_PROGRESS` with no winner, so every pair stays legal.
- **Winner read from `currentPlayer` (rejected).** A win does not switch the turn, so the field can go. But any code that moves the turn, undo included, changes the winner.
- **Tagged union (deferred).** Where the language has one, put the winner inside the `WON` case.

### 2 · One win check over four direction vectors → NFR: move cost

**Check for a win from the placed cell only, with one helper looped over four direction vectors.** Only the new disc can complete a line, so the check reads at most 21 cells (Right-sizing) and not the 42 of the board.

- **Four checker classes (rejected).** A `WinChecker` interface with horizontal, vertical and two diagonal classes is a [Strategy](../patterns/gof/behavioral/strategy.md). The four bodies differ only in two numbers, the step.
- **Vectors (chosen).** The vectors are `(0,1)`, `(1,0)`, `(1,1)` and `(-1,1)`. The helper `countInDirection(row, column, dr, dc, color)` counts matching discs until a different cell or the edge. Then `checkWin` adds the count for `(dr,dc)`, the count for `(-dr,-dc)` and 1 for the placed disc, and wins at 4 or more. One behaviour, stated once, is [do not repeat yourself](../principles/dry.md).

### 3 · One owner for each rule → NFR: encapsulation

**Put grid rules on Board and game rules on Game, and keep Player as data.** Each class has one reason to change ([separation of concerns](../principles/separation-of-concerns.md), [single responsibility](../principles/single-responsibility.md)).

- **Board owns grid rules.** Bounds, the lowest-free-row scan, the full test and win detection depend only on the grid. The method `placeDisc` checks its own column, so one place decides what a legal column is.
- **Board is visible to Game only (chosen).** Game exposes `getCell` for reads, and there is no `getBoard`: it hands out `placeDisc`, and a caller can drop a disc out of turn. In TypeScript, the package entry file exports Game and not Board, so only tests inside the package import Board. Game's fields are `#` fields, which stay private at run time. Python has only an underscore convention: a caller can reach `_board`, so NFR-2 is not enforced there.
- **Game owns game rules.** Turn order, state, winner, and the rejection of a move out of turn or after the end.
- **Player is data.** A Player interface with Human and Bot subclasses is rejected: a player has no behaviour to vary.
- **No `canPlace` (rejected).** Nothing calls it. A bot that wants to skip full columns reads the top row with `getCell`.

### 4 · Validate in a fixed order, write once → NFR: fail closed

**Run every check that can reject before the first write: game state, then turn, then the column.** The first two read Game fields only. Then `placeDisc` writes only after it finds a free row, so a -1 leaves the grid as it was.

After a landing nothing can reject. `makeMove` calls `checkWin` first and `isFull` second, so a last-cell win is a win (FR-3). A win calls `finish(player)`, a full board calls `finish(null)`, and any other move switches the turn.

### 5 · Extensions land beside the core → NFR: evolvability

**Add each extension as a parameter or a new collaborator, never inside the order of the move checks.** Each touches at most 2 existing classes, and the design stays [open for extension](../principles/open-closed.md).

- **Board size.** `rows` and `cols` are the only dimensions placement uses. Make them constructor parameters. Then re-check the win length of 4, the vectors and the 34-read bound. Touches Board and the Game constructor.
- **Undo.** Game keeps a `moveHistory` of `Move` values, `(player, row, column)`, like a [command](../patterns/gof/behavioral/command.md) history. Undo pops one, calls a new `Board.clearCell(row, column)` and restores the turn. If the popped move ended the game, it sets IN_PROGRESS with no winner through `finish` (deep dive 1). Touches Game and Board.
- **Computer opponent.** A `BotEngine` reads the board through `getCell` and returns a column. The caller passes it to `makeMove(currentPlayer, column)`, so the rules do not change. Touches 0 classes.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Game** — no AWS service; a TypeScript 5 class, or a Python 3.12 class. One object a game.
- **Board** — no AWS service; a TypeScript 5 class holding a 6 × 7 array, or a Python 3.12 class.
- **Player** — a read-only TypeScript class, or a frozen Python dataclass.
- **GameState** — a string-literal union, or a Python `Enum`.
- **DiscColor** — a string-literal union, or a Python `Enum`.

### Cost
<!--meta polarity=cost-->

- **Nothing to run** — a library in the caller's process, under 1 KB a game; no server, as of 2026-11.
- **Engineering time** — only spend.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — one engineer, about 3 days to step 3 (assumed).
- **Run** — the calling service's team; no on-call of its own.
- **Watch** — alarm on state `WON` with no winner (NFR-1), and on a p99 move time over 1 ms (NFR-5).
- **Pages someone** — A win missed or invented: copy the grid with `getCell` into a test and run `checkWin` from each disc. A full board still in progress: check that `isFull` reads all 7 top cells. A state written outside `finish`: find the second writer.

## How it grows
<!--meta block=growth-->

- **Step 1 · One Game class** — Game holds the grid, the turn, the state enum and the direction loop, with Player, GameState and DiscColor. It meets FR-1 to FR-4 for one caller at a time.
- **Step 2 · Extract the Board** — Game now mixes 3 game rules with 4 grid operations, and undo or a bot needs grid code without turn code. Move the grid, placement, full and win tests to Board.
- **Step 3 · Seal the Board** — A public Board lets a caller place a disc out of turn, which breaks NFR-2 and NFR-3. Make Board and its writers visible to Game only and add `Game.getCell`. This is the board in the architecture.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **Illegal flag combinations cannot be written.** One enum holds one of 3 states.
- **One reason to change per class.** Grid rules sit on Board and game rules on Game, so each is tested alone.
- **One edit per win-logic fix.** One helper replaces four classes, and a five-in-a-row rule changes one threshold.

### What it gives up
<!--meta polarity=con-->

- **Won with no winner stays writable.** Only `finish` keeps state and winner paired, so a second writer breaks NFR-1. This is the biggest flaw.
- **A rejection has no reason.** `makeMove` returns false for four causes, and `placeDisc` returns -1 for range and full. A result type fixes it once callers must react per reason.
- **Python does not seal the Board.** NFR-2 is enforced only in TypeScript (deep dive 3).
- **One caller at a time.** Two callers can both pass the turn check, so a caller that shares a game needs a lock.
- **A game lives in memory.** A process exit loses it.
- **Each move rescans.** The cost is in Right-sizing; a `heights[]` index pays off only on a large board.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Reject an out-of-turn move before any cell changes** — Red has just moved and tries again. The turn check fails first, so no cell changes and Yellow keeps the turn.

- **Hold the state as one three-value enum, written by one method** — The enum rules out the flag combinations. The method finish sets the winner and the state together, so only that method can pair them wrongly.

  ```typescript
  type GameState = "IN_PROGRESS" | "WON" | "DRAW";

  class Game {
    #state: GameState = "IN_PROGRESS";
    #winner: Player | null = null;

    #finish(winner: Player | null): void {
      this.#state = winner ? "WON" : "DRAW";
      this.#winner = winner;
    }
  }
  ```

- **Add a computer opponent as a separate collaborator** — A BotEngine only picks a column (deep dive 5), so the rules never change.

### Bad
<!--meta polarity=bad-->

- **One WinChecker class per direction** — Four classes that differ only in their step add a Strategy for a choice that never varies. Split by win shape, not direction, and only when win shapes vary.
- **Three boolean flags for the game state** — Each flag can be set alone, so a game can read as won and drawn together.
- **One bool or -1 for every rejection** — Once a caller must react per reason, it has nothing to branch on. Return a small result type then.
- **A per-column height index on a 42-cell board** — The index is state every move must keep in sync, and a missed update corrupts placement.

## Use cases
<!--meta block=usecases-->

- **An object-modelling interview round on a turn-based board game** — The rules are fixed, so the round tests class boundaries. It asks which object owns the grid, which owns turns and state, and which holds only data.
- **A two-player game backend that must survive bad input** — A client can send an out-of-range column or a move out of turn. You validate before any write, so a rejection leaves everything as it was.
- **A game session whose status callers read after every move** — One state value tells them whether play continues, someone won or the board filled.
- **A game that will grow undo, board sizes or a bot** — Each extension has its own place (deep dive 5).

## What's expected at each level
<!--meta block=levels-->

- **Junior** — splits the code into a board, players and an orchestrator. Finds the lowest empty row. Checks horizontal and vertical wins, with a hint for diagonals.
- **Mid-level** — separates the classes unprompted: Game orchestrates, Board owns the grid and win detection, Player is data. Checks state, then turn, then column, before any write. Uses the direction-vector form, not four methods. Places one extension without coding it.
- **Senior** — justifies the boundaries aloud: why Player is data, why the state is an enum, why win detection sits on Board. Catches an out-of-range column and a last-cell win unprompted.
- **Staff** — names the gap the enum leaves, won with no winner, and the `finish` rule that closes it. Argues a result type over a bare false.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Separation of Concerns](../principles/separation-of-concerns.md) — Grid geometry lives on Board, turn and state rules on Game, so the two reasons to change never mix
- [Single Responsibility Principle](../principles/single-responsibility.md) — Each class carries one job — Board the grid, Game the flow, Player the data — and one reason to change
- [Don't Repeat Yourself (DRY)](../principles/dry.md) — Four win directions collapse to one countInDirection helper driven by (dr,dc) vectors, so a fix lands once not four times
- [You Aren't Gonna Need It (YAGNI)](../principles/yagni.md) — A per-direction WinChecker Strategy is refused because Connect Four's win geometry is fixed forever
- [Keep It Simple (KISS)](../principles/kiss.md) — A three-value GameState enum replaces three coupled booleans, killing the impossible combinations
- [Value Object](../patterns/ddd/value-object.md) — Player is a name-and-colour data holder with no logic, and Move records (player,row,col) for undo
- [Composition over Inheritance](../principles/composition-over-inheritance.md) — A computer opponent is a separate BotEngine collaborator, not a BotPlayer subclass, keeping Player pure
- [Open/Closed Principle](../principles/open-closed.md) — Board size, undo, and a bot opponent each slot in behind makeMove and Board without editing the core rules
- [Strategy](../patterns/gof/behavioral/strategy.md) — Refuses a WinChecker Strategy for win detection: the four directions differ only in step values, so one helper driven by vectors replaces four classes

<!-- relationships:end -->
