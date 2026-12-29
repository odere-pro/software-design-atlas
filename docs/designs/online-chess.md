---
title: Online Chess
description: "Match players by rating, run 500K real-time games where the server owns every board and clock, and rank 10M players live"
area: designs-advanced
owner: Oleksandr Derechei
tags: [concurrency, state-management, latency, validation]
status: stable
aliases: [Chess.com, Lichess, multiplayer chess]
solves: [two workers both claim the same waiting player and double-book them into two matches, keeping live session state in a shared store makes every action pay a network round trip, a server that holds in-memory sessions crashes and takes every one of them down with it, a distant player keeps losing on the clock because their own network lag comes out of their own time, showing someone their exact rank means counting millions of rows above them on every request]
asks: [How do I keep both sides' countdown timers fair in an internet board game when one has a slow connection?, "Build a site where people find an opponent of similar strength, play timed board games and climb a world ladder.", How would you make a website where two strangers play a board game against each other with a timer?, "How can a stateful game server fail over mid-match without losing moves, using an append-only move log and fencing generations?"]
---

# Online Chess

An online chess platform pairs strangers by rating, runs each game on a server that checks every move and owns both clocks. It ranks every player on one ladder. The design turns on two rules: the server decides and clients only display, and every move is durable before anyone sees it.

## Understanding the problem
<!--meta block=description-->

Players are paired by rating, play on countdown clocks, then move on a global ladder. The hard parts: losing no move when a server crashes, booking no player twice, keeping the clock fair to distant players, showing an exact rank.

## Explained
<!--meta block=explain-->

Keep each live game in the memory of one game server, its owner, so checks and clocks need no store read. Before telling either player about a move, the owner appends it to the game's row, guarded by a generation number that counts its owners. Choose it over stateless servers that load each move's game, which let two servers race on one game.

**Example.** A server is cut off after move 40. The new owner bumps the generation and replays 40 moves. The old server's move 41 matches no row.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. A player who asks for a time control gets a partner within 30&nbsp;s, or is told nobody was found. The partner wants the same control and is rated within 50 points, the window widening by 25 points a second. A request is paired at most once. A fast-store failover can add a second game, which aborts unrated.
2. The server rejects an illegal or out-of-turn move and runs both clocks with their increment. A game ends by mate, resignation, draw or a clock at zero. A side that makes no first move within 30&nbsp;s aborts the game, unrated.
3. Anyone reads the top-50 leaderboard and a player's exact rank, ties sharing a rank. Both reflect a finished game within 5&nbsp;s.

Out of scope: sign-in, spectating, chat, puzzles, analysis, tournaments, anti-cheat, a permanent archive.

### Non-functional
<!--meta requirement=nfr-->

- **Latency** — from a move's arrival to the opponent's copy leaving the server, p99 ≤ 20&nbsp;ms. End to end ≤ 200&nbsp;ms for players within 90&nbsp;ms one way.
- **Consistency** — both players see one board and one pair of clocks. An accepted move survives the loss of one server or zone. After a server loss, a game pauses with clocks frozen and resumes within 10&nbsp;s.
- **Fair clock** — a player whose round trip is ≤ 200&nbsp;ms loses no clock time to distance, as a median over a game.
- **Scale** — 500K concurrent games at the peak, 1M players online; 10M rated players; 5,600 rank and leaderboard reads a second.
- **Availability** — 99.9% of match requests and moves succeed each month.
- **Retention** — a finished game's moves are kept at least 30 days.

## Right-sizing
<!--meta block=sizing-->

- **Load** — Assume a blitz game of 360&nbsp;s and 80 plies, one side's move each. A bracketed code names a sourced figure; a comfort line is a safe load.
- **Connections** — 500K × 2 = **1M sockets**. Assume at most 5,000 games (10,000 sockets) per server, 15% of a raisable 65,535 file-descriptor limit (conn-ws-host, comfort line). A lost zone must leave 100: **150 game servers**. Load-test CPU and memory at 1,110 moves/s and 5,000 pings/s.
- **Games and moves** — 500K ÷ 360&nbsp;s = **1,389 starts/s**, and as many ends. Moves: 500K × 80 ÷ 360&nbsp;s = **111,000 appends/s**. Other row writes: a game takes an insert, claim, result and rated flag. Each player takes a rating change and update. 8 × 1,389 = **11,100/s**.
- **Shards** — 122,100 ÷ 6,000 row writes/s per 16-vCPU primary (pg-write-rows, comfort line) = 20.4: **24 shards**, 5,090/s each. One primary holds 6,000 ÷ ((80 plies + 8 other writes) ÷ 360&nbsp;s) = **24,000 games**. **Storage** — a game row, 80 plies × 2&nbsp;B plus a 200&nbsp;B header, is under 1&nbsp;KB. At peak, 1,389 × 86,400 = 120M games a day: 3.7 terabytes (TB) in 31 days. Rating changes, 240M a day × 130&nbsp;B with index (assumed), take 1&nbsp;TB. In all, **4.7&nbsp;TB**, 195 gigabytes (GB) per shard.
- **Match requests and API** — two per game: **2,800/s**. Assume a 5&nbsp;s average wait: 14,000 players wait, each searched once a second. With those and 5,600 reads, the API handles 22,400/s. An assumed 3,000/s per vCPU needs 8 vCPU: **3 instances of 4**, one spare.
- **Fast store** — 6 operations per request (subscribe, add, search, claim, publish, unsubscribe) are 17,000/s. Add 14,000 searches, 2,800 rank writes and 5,600 rank reads: **39,000 ops/s**. That is 54% of one node's 72,000 (cache-node-ops, comfort line): one node, one replica. The rank set is 10M × about 100&nbsp;B = **1&nbsp;GB**.
- **Traffic out** — moves 111,000 × 2 messages × 100&nbsp;B = 22 megabytes (MB)/s. Pings, 1M ÷ 2&nbsp;s × 70&nbsp;B with headers (assumed), are 35&nbsp;MB/s: **57&nbsp;MB/s**.

## Core entities
<!--meta block=entities-->

A player's first rated game creates their row and rank; until then they count as 1500.

```sql summary="SQL — tables"
CREATE TABLE game (
 game_id uuid, start_day date, -- UUIDv7 carries the day
 white_id uuid, black_id uuid,
 white_before int, black_before int,
 time_control text, -- "3+2": 3 min, +2 s a move
 owner text, generation bigint,
 ply int, moves bytea,
 white_ms int, black_ms int, last_move_at timestamptz,
 result text, rated boolean,
 PRIMARY KEY (game_id, start_day)
) PARTITION BY RANGE (start_day);
CREATE INDEX to_rate ON game (game_id) WHERE result <> 'aborted' AND NOT rated;
CREATE TABLE player (player_id uuid PRIMARY KEY, rating int);
CREATE TABLE rating_change (player_id uuid, game_id uuid, delta int,
 PRIMARY KEY (player_id, game_id)) PARTITION BY RANGE (game_id); -- by day
```

In the fast store:

- **Pool** — a sorted set per time control: member the player id, score the rating with the wait start as its fraction. **Channel** — `match:{playerId}`.
- **Lease** — `server:{id}` and the rating worker's, refreshed every 1&nbsp;s, expiring after 5&nbsp;s; the worker's after 3&nbsp;s. **Rank set** — member the player id, score the rating.

## The interface
<!--meta block=interface-->

Every call carries a signed token with the player id; a socket accepts only its game's two players.

```http summary="The calls"
POST /matchmaking // long-poll, about 30 s
{"timeControl":"3+2"}
→ 200 {"gameId":"…","server":"gs-17.…","color":"white"}
→ 204 // nobody paired; post again

GET /games/{gameId}/server
→ 200 {"server":"gs-42.…"}

WS wss://{server}/games/{gameId}
client → move {"ply":41,"move":"e7e5"} // from, to, any promotion; resent until acked
client → resign {} | draw {} // offer, or accept one
server → state {"moves":"…","whiteMs":…,"blackMs":…} // on every connect
server → drawOffered {} // stands until its receiver moves
server → ack {"ply":41,"accepted":true,"reason":"illegal|turn","whiteMs":…,"blackMs":…}
server → opponent {"ply":41,"move":"e7e5","whiteMs":…,"blackMs":…}
server → end {"result":"1-0|0-1|draw|aborted","reason":"mate|resign|draw|flag|abort"}
server → moved {}

GET /leaderboard?offset=0&limit=50
→ 200 [{"rank":1,"playerId":"…","rating":2850}]
GET /players/{playerId}/rank
→ 200 {"rank":4210,"rating":1650}
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="Setup goes through the API, play to the owner."
flowchart TB
    Client["Client"]
    LB["Load balancer"]
    API["API service · pairing, placement, rank reads"]
    Fast[("Fast store · pool, channels, leases, rank set")]
    GS["Game servers · one owner per game"]
    Store[("Game store · sharded, standby each")]
    Worker["Rating worker"]
    Client -->|"POST /matchmaking, GET"| LB
    LB -->|"same calls, spread over zones"| API
    API -->|"claim script, matchFound, leases, rank reads"| Fast
    API -->|"create game, read owner and ratings"| Store
    Client -->|"WebSocket to the owner"| GS
    GS -->|"claim, then 1 · guarded append"| Store
    GS -->|"2 · broadcast the move"| Client
    GS -->|"lease every 1 s"| Fast
    Worker -->|"finished games, new ratings"| Store
    Worker -->|"rank set, lease every 1 s"| Fast
```

### Components & communication {#architecture-h3-1}

- **Client** — connects straight to its game's owner: a proxy adds latency. **Load balancer** — spreads calls over three zones, for availability.
- **API service** — stateless; pairs players, reads ranks, for FR-1 and FR-3. **Fast store** — in memory, for FR-1, FR-3 and 39,000 ops/s.
- **Game servers** — run the games, for FR-2, latency and 1M sockets. **Game store** — relational, sharded, for consistency and 111,000 appends/s.
- **Rating worker** — writes all ratings, for FR-3. Rejected: the owner rating at game end, where a crash loses it.

### Where each requirement lands {#architecture-h3-2}

- FR-1 — claim script (dive 4).
- FR-2 and latency — the owner's memory (dive 1).
- FR-3 — Rating worker, rank set (dive 5).
- Consistency — guarded append, claim, leases (dive 2). A lost zone or primary misses 10&nbsp;s (dives 2, 7).
- Fair clock — round-trip credit (dive 3).
- Scale and retention — shards, day partitions (dive 6).
- Availability — three zones (dive 7).

## Deep dives
<!--meta block=deepdives-->

### 1 · Where the live game lives → NFR: latency

**Keep each live game in its owner's memory.** The owner holds the board, clocks and flag timer, which ends the game at a clock's zero plus dive 3's credit. It handles one move at a time, as an [actor](../patterns/concurrency/actor-model.md). Assume a move's cross-zone append takes under 10&nbsp;ms p99. Rejected: stateless servers, where two race on one game and the timer has no home.

### 2 · No lost move, no second owner → NFR: consistency

**Append each move to the game's row, guarded by its generation, before you tell either player.** A crash never puts players ahead of the record ([write-ahead log](../patterns/distributed/coordination/write-ahead-log.md)). The board is the row's moves replayed ([event sourcing](../patterns/architecture/event-sourcing.md)).

```sql summary="SQL — append and claim"
UPDATE game SET moves = moves || :move, ply = ply + 1,
 white_ms = :w, black_ms = :b, last_move_at = now()
 WHERE game_id = :g AND start_day = :d
 AND generation = :gen AND ply = :n;
UPDATE game SET owner = :me, generation = generation + 1
 WHERE game_id = :g AND start_day = :d AND generation = :seen
RETURNING *;
```

A loading server's claim returns the row. It replays the moves, or sends `end` if a result is set. The result write has the same guard. When a [conditional write](../patterns/distributed/coordination/conditional-write.md) matches no row, the owner reads the generation. If newer, another server owns the game: it sends `moved`. If its own, an earlier try landed, and it broadcasts.

A client that loses its socket, or hears no ping for 4&nbsp;s, asks the API for the owner. While that owner's lease is live, the API returns it and the client retries each second. Once it expires, the API picks a live server by a [consistent hash](../patterns/distributed/routing/consistent-hashing.md) of the game id. **Not covered (FR-2):** if the owner is lost while both players are away, the game has no result until one returns.

For one lost server, expiry, retry and claim take at most 5 + 1 + 1 = 7&nbsp;s. **Not covered (NFR-2):** a lost zone makes a third of the 1M clients ask each second, past the API's 24,000/s and the fast store's 72,000. Their games can pause past 10&nbsp;s. A new owner restarts the mover's clock at the time left in the row, so the pause and the thinking before it cost nothing. A player's own disconnect stops no clock. Rejected: reading the owner off the hash, since adding a server moves running games.

An owner cut off only from the fast store still pings. From lease expiry until 10&nbsp;s after a refresh succeeds, it reads a game's generation once before pinging both players. If newer, it sends `moved`, within 2&nbsp;s of the new claim. If the read fails, it sends no ping. In a fast-store failover all owners read: 500K ÷ 2&nbsp;s ÷ 24 = 10,400/s a shard, beside 5,090 writes/s; load-test it.

### 3 · A fair clock across uneven distance → NFR: fair clock

**Credit each move with the mover's measured round trip, capped at 200&nbsp;ms.** From a side's second move, its clock runs from the server's send to the reply's arrival, one full round trip included. A first move is not charged; it has FR-2's 30&nbsp;s, for White from the first `state` sent.

The server pings every 2&nbsp;s and keeps the median of the last 10 round trips. It charges elapsed time minus that median (at most 200&nbsp;ms), floored at zero, then adds the increment. Rejected: a client-run clock, which the client can stop; half the round trip, which charges one leg.

### 4 · Pairing without booking anyone twice → FR-1

**Claim both players with one atomic fast-store script.** This [optimistic concurrency](../patterns/distributed/coordination/optimistic-concurrency-control.md) prevents a [race condition](../hazards/race-condition.md) with no lock.

The API node subscribes to its player's channel, then adds the player to the pool; a repeat request overwrites the entry. Each second it runs the script on the nearest candidate that fits both players' FR-1 windows, skipping wait starts over 30&nbsp;s old. If both remain, it removes them and returns 1, else 0. At a 204 or a lost connection, a script removes the player only if the wait start is still its own.

On 1, the node inserts the game with an owner from dive 2's hash, then publishes `matchFound` to both channels ([pub/sub](../patterns/messaging/pubsub.md)). On 0, it tries the next candidate. If its player's entry is gone, even when a 204 is due, the player was claimed. The node waits for `matchFound`.

The replica lags, so a failover can bring back a claimed player or drop a waiting one. **Not covered (FR-1):** after such a drop, or a node crash after the script, players hear nothing until they post again. A node crash before the script leaves its player claimable for up to 30&nbsp;s; that game aborts unrated. Rejected: two removes, where a crash between them strands one; a pool split across nodes, which the script cannot span.

### 5 · Exact rank among all players → FR-3

**Serve rank from a sorted set of every player's rating**, a [materialized view](../patterns/distributed/coordination/materialized-view.md). Rank is one plus the players rated higher, which a skip list counts in O(log n). Rejected: a B-tree, which walks O(rank) entries.

The active worker holds a fast-store lease; a standby takes over at expiry. Each second it reads finished, unaborted games not yet rated. One transaction per player inserts a rating change and, only if that row is new, adds the Elo delta from the pairing-time ratings. It then writes the set and marks the game rated, so a retry repeats nothing. After a fast-store failover it rewrites the set from the player table. **Not covered (FR-3):** some ranks are stale until then; a lost worker's batch waits over 5&nbsp;s. At peak, 10M writes at the 21,000/s left under 60,000 take 8 minutes.

### 6 · Writes past one store → NFR: scale; retention

**[Shard](../patterns/distributed/routing/sharding.md) games by game id, and players and rating changes by player id.** Games and rating changes drop each day's partition 31 days on. Rejected: a key-value store priced per write, about $180,000 a month (ddb-wru); a log with no conditional append, where an old owner's append succeeds.

Every service hashes an id to one of 1,024 slots and reads its shard from a slot map. A game uses the map version current at its id's time, so a new map moves no game. A slot's players move by copy, a write pause, then a map switch.

### 7 · Staying up → NFR: availability

**Run every tier in three zones, each shard with a synchronous standby in another.** While a shard fails over, owners freeze its games' clocks and retry the append. **Not covered (NFR-2):** Patroni's leader lease, set to its 20&nbsp;s minimum with `retry_timeout` 5&nbsp;s, still lets a lost primary pause its games past 10&nbsp;s. With its standby down, a primary accepts moves alone, and its loss can lose them. Rejected: strict mode, which stops those games; an asynchronous standby, which loses acknowledged moves.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Load balancer** — Application Load Balancer, or HAProxy.
- **API service, rating worker** — Amazon Elastic Container Service (ECS) on 3 c8g.xlarge and 2 c8g.large, one worker active; or Kubernetes.
- **Fast store** — ElastiCache for Valkey, cache.r7g.large primary and replica; or Valkey.
- **Game servers** — 150 Amazon EC2 m8g.large with public names; or self-run Linux hosts.
- **Game store** — PostgreSQL on 48 EC2 m8g.4xlarge, a primary and standby per shard; or Citus. Patroni runs failover, its leader lease in etcd on 3 c8g.large.

### Cost
<!--meta polarity=cost-->

- **About $59,000 a month** — at peak all month; AWS list prices as of 2026-11.
- **Game store, $32,200** — 48 × $0.71808 × 730&nbsp;h (ec2-m8g-4xlarge) = $25,160. Disks of 250&nbsp;GB, 12,000&nbsp;GB gp3 (ebs-gp3-gb) = $960. 3,000 extra disk operations/s a volume, assumed (ebs-gp3-iops) = $720. Writes cross zones to the standby, and two in three to the primary: 122,100/s × 1.67 × 500&nbsp;B (assumed) is 267,000&nbsp;GB × $0.02 = $5,340.
- **Game servers, $10,400** — 150 × $0.08976 × 730&nbsp;h (ec2-m8g-large) = $9,830; addresses (ec2-ipv4) = $548.
- **Traffic out, $13,500** — 57&nbsp;MB/s is 150,000&nbsp;GB a month × $0.09 (dto-internet), an upper bound.
- **The rest, $2,900** — 5 c8g.large (ec2-c8g-large) = $290; 3 c8g.xlarge at twice the price = $349. The load balancer, 336 capacity units if each of 8,400 calls/s connects anew (alb-hour, alb-lcu) = $1,980. 2 cache nodes (ec-r7g-large) = $256.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Team** — four engineers build step 1 in ten weeks; two run it, six on call.
- **Watch** — append p99 over 10&nbsp;ms; shard writes over 5,500/s; a server over 5,000 games, or a fleet mean over 3,400. Fast store over 60,000 ops/s; a finished, unaborted game not rated after 5&nbsp;s.
- **Pages someone** — Shard with no primary for 60&nbsp;s: promote its standby by hand. Zone loss: add game servers elsewhere. Fast-store failover: check the rewrite ran.

## How it grows
<!--meta block=growth-->

- **Step 1 · One store** — The board with eight game servers and one shard pair. About $3,500 a month.
- **Step 2 · Shard the store** — Past 24,000 games, row writes pass 6,000/s. Split by dive 6's slot map: 24 shards at peak. About $1,300 a month per pair.
- **Step 3 · Grow the game fleet** — Past 25,000 games, a lost zone leaves five servers over 5,000 each. The peak needs 150, about $70 a month each. This is the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**The biggest flaw: every move is a database write.**

### What it buys
<!--meta polarity=pro-->

- **Lock-free pairing, and exact rank in O(log n).**

### What it gives up
<!--meta polarity=con-->

- **A lost server pauses its games.** A lost shard primary or zone exceeds NFR-2's 10&nbsp;s.
- **The 200&nbsp;ms cap has two costs.** Longer trips pay the excess; a delayed pong buys time up to it.
- **A fast-store failover can pair a player twice or drop one.** Ranks can go stale.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Append before you broadcast** — No crash outruns the record (dive 2).
- **One script claims both players** — No race books a player twice (dive 4).

### Bad
<!--meta polarity=bad-->

- **Loading the game per move** — Two servers race on one game (dive 1).
- **Lag credit with no cap** — Delayed pongs earn unlimited time (dive 3).

## Use cases
<!--meta block=usecases-->

- **A turn-based game with server clocks** — One server owns each game; credit each move's round trip.
- **A short session one server owns** — A live quiz: guard each append with a generation a new owner bumps.
- **Exact rank among millions** — A sorted set one worker writes, rebuilt from the table.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — builds pairing, a server-run game and a leaderboard.
- **Senior** — counts per-move writes, shards the store, fences an old owner.
- **Staff+** — says when the clock starts, claims pairs atomically, serves rank from a rebuildable view.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Actor Model](../patterns/concurrency/actor-model.md) — each live game is owned by one server that holds its board and clocks in memory and processes its own moves serially
- [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) — gameId is mapped to a live game server by a consistent hash at start or takeover, so both players get one answer; the claim then pins the game
- [Write-Ahead Log](../patterns/distributed/coordination/write-ahead-log.md) — every accepted move is appended to a durable log before it is broadcast, so a crash can never leave players ahead of the record
- [Event Sourcing](../patterns/architecture/event-sourcing.md) — a replacement server rebuilds the board by replaying the move log, so no snapshot is needed
- [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) — two matchers racing for the same waiting player are resolved by one atomic script claiming both, where exactly one wins and losers try another, no lock held
- [Conditional Write](../patterns/distributed/coordination/conditional-write.md) — a generation counter on the game row guards every write with WHERE generation = :gen, so a cut-off old owner's updates match no row
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — exact rank is served from a Valkey sorted set computed from finished games, never the source of truth and rebuilt from the player table
- [Publish-Subscribe](../patterns/messaging/pubsub.md) — the API node that claims a pair publishes matchFound on a channel keyed by playerId to whichever node holds that player's long-poll

<!-- relationships:end -->
