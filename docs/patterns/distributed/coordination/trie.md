---
title: Trie
description: A tree keyed by characters, so every string sharing a prefix shares a path and prefix lookups cost the prefix length
area: distributed-data
owner: Oleksandr Derechei
tags: [data-modeling, read-optimization]
status: stable
aliases: [prefix tree, digital tree, radix tree, typeahead index, autocomplete index]
solves: [Typeahead is too slow when every keystroke is matched against millions of stored phrases, Looking up every key that starts with some text scans the whole table, "Storing millions of similar strings, such as URLs or words, wastes memory on repeated beginnings", Spell check or autocomplete must list all words sharing the first few letters, the search box should suggest completions for a phrase while the user is still typing it]
asks: [How do I return the top five suggestions for each typed letter from ten million past search queries?, What is the data structure called where words are stored letter by letter along branches that they share?, How does a phone guess the rest of a word after I type two letters?, "Which in-memory structure gives longest-prefix match for IP routes, with lookup cost independent of the number of entries?"]
---

# Trie

A prefix tree: each edge is one character and each path from the root spells a stored string, so finding everything that starts with a prefix means walking to one node and reading below it.

## What it is
<!--meta block=description-->

Autocomplete over a sorted list of 10 million phrases needs a binary search for each keystroke, and still has to read every match under the prefix. A trie stores the phrases as paths of characters, so all strings with the same prefix share the same first nodes. A lookup walks one node per typed character, then collects or ranks the strings below. Typeahead, spell suggestions and longest-prefix route matching all depend on that shape.

## Explained
<!--meta block=explain-->

A trie stores strings as paths of characters, one edge per character, so every string that starts the same way shares the same first nodes. To find completions you walk one node per typed character, which costs the prefix length and not the size of the data, then read what sits below that node. Choose it over a sorted list with binary search when you answer a query on every keystroke. Choose a hash map when you only ever look up whole keys. To keep suggestions fast, store the few best completions at each node, so a lookup is one node read, and rebuild them offline from query counts.

- **Memory.** A trie spends one node per character, far more than the text, so merge single-child chains into one string-labelled edge (a radix trie).
- **Stale ranks.** Counts shift between rebuilds, so a new query surfaces only after the next swap.
- **Prefix only.** A trie cannot find a word in the middle of a string, so pair it with an inverted index.

**Example.** A search box suggests queries from 10 million past phrases averaging 20 characters. A sorted list needs about 23 comparisons to find the prefix "ca", then reads every phrase under it, perhaps 400,000, to rank them. A trie walks 2 nodes and reads the 5 suggestions cached on the second one, so the lookup is 2 node reads plus one cached list, with no scan of the 400,000 matches. The price is memory: at most 200 million nodes (no shared prefixes) at an assumed 30 bytes each is about 6 gigabytes, before prefix sharing and radix compression shrink it. A nightly job rebuilds counts and swaps the new trie in.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a typed prefix become a ranked list of suggestions? The query walks one edge per character to a node, and that node already holds its top completions."
flowchart LR
    U["Client: types 'ca'"]
    subgraph T["Trie service"]
        Root(("root"))
        C(("c"))
        A(("ca"))
        Top[("Top 5 completions cached at the node")]
    end
    Build["Offline job: query counts"]:::ext
    U -->|"1 prefix"| Root
    Root -->|"2 edge c"| C
    C -->|"3 edge a"| A
    A -->|"4 read the node's list"| Top
    Top -->|"5 suggestions"| U
    Build -->|"6 rebuild and swap"| T
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="How do inserts reuse shared prefix nodes, and how does a prefix query find every word below? Insert follows or creates one node per character; the query stops at the prefix node and reads below it."
sequenceDiagram
    participant C as Caller
    participant T as Trie
    C->>T: insert "car"
    T->>T: create c, a, r and mark r as a word end
    C->>T: insert "cat"
    T->>T: reuse c and a, create t
    C->>T: startsWith "ca"
    T->>T: walk c then a
    T-->>C: collect words below: car, cat
```

## Variations
<!--meta block=variations-->

- **Radix (compressed) trie** — A chain of single-child nodes collapses into one edge labelled with a string. It cuts node count sharply on sparse sets such as URLs or words.
- **Top-k cached per node** — Each node stores the few best completions for its prefix, so a query reads one node instead of walking the subtree. Ranks go stale until the next rebuild.
- **Longest-prefix match** — A lookup remembers the deepest node that marks a stored entry and returns it. IP routing tables work this way, with bits instead of characters.
- **Bitwise or level-compressed trie** — Keys are bit strings and several levels merge into one array-indexed node, which keeps routing lookups to a few memory reads.
- **Sharded by prefix** — Split the trie across servers by the first one or two characters. Hot prefixes such as "a" or "s" can still overload one shard, so replicate them.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Lookup cost is the prefix length** — the walk to the prefix node is the same at any entry count.
- **Prefix queries are one walk** — everything under the prefix sits below one node, with no scan and no sort.
- **Shared prefixes share storage** — many phrases that start alike store their common start once.
- **Longest-prefix match is natural** — you keep the last matching node while walking, which is what routing and URL matching need.

### Cons
<!--meta polarity=con-->

- **Memory per node is large** — a pointer per child dwarfs one byte of text, so merge chains into radix edges and compare resident memory on a sample of your real keys.
- **Rankings go stale** — cached top-k lists change only on rebuild, so a new query waits for the next swap.
- **Only prefixes match** — "phone case" will not be found by typing "case".
- **Typos break the walk** — one wrong early character leads to the wrong subtree, so add fuzzy matching or a spell-corrector in front.
- **Updates under load are awkward** — locking nodes slows readers, so prefer a read-only trie rebuilt offline over live mutation.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You suggest completions as the user types**, and each keystroke must answer in a few milliseconds.
- **You match the longest stored prefix**, such as a route, an IP range or a URL path.
- **Many strings share long prefixes**, and a sorted list or hash map would repeat or miss them.

### Avoid when
<!--meta polarity=avoid-->

- **You match words anywhere in the text**; an [inverted index](inverted-index.md) is the right structure.
- **The set is small**, a few thousand strings, where a sorted array and binary search is simpler.
- **Memory is tight and keys are long and unrelated**, so there is little prefix sharing to exploit.
- **Rankings must update within seconds**, or memory stays over budget after radix compression; an inverted index is the better fit.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Cached top completions for a search box** — Your search box suggests from 10 million past phrases. Typing "ca" walks 2 nodes and returns the 5 suggestions cached on the second, so you never rank the 400,000 phrases below it. A nightly job rebuilds the counts and swaps the new trie in, so readers never wait on a write.

  ```typescript
  type Node = { kids: Map<string, Node>; top: string[] };

  function suggest(root: Node, prefix: string): string[] {
    let node: Node | undefined = root;
    for (const ch of prefix) {
      node = node.kids.get(ch);
      if (!node) return [];
    }
    return node.top; // best 5, rebuilt nightly
  }
  ```

- **Longest-prefix match in a routing table** — Your router must pick the most specific stored prefix for each destination address. Walk the address bits and keep the deepest node that marks a stored entry. The walk costs at most the address length, so lookup time does not grow with the number of routes.

- **Radix edges for URL paths** — Your gateway matches request paths against stored routes. Collapse each chain of single-child nodes into one string-labelled edge, which cuts the node count on sparse sets such as URLs. Compare resident memory on a sample of your real paths before you ship, because one node per character costs far more than the text. See [API routing](../routing/api-routing.md).

- **Trie beside an inverted index** — Your users type prefixes and also search for words inside phrases. Serve completions from the trie and word matches from an [inverted index](inverted-index.md). Typing "case" then still finds "phone case", which the trie alone cannot reach.

### Bad
<!--meta polarity=bad-->

- **A trie for word search inside phrases** — You build a trie so users can find "phone case" by typing "case". The walk starts at the first character, so the phrase sits in the "p" subtree and never matches. Use an [inverted index](inverted-index.md) for words anywhere in the text.
- **A trie over a few thousand strings** — You hold a few thousand product codes and build a trie for them. Each node carries a pointer per child, so memory grows far past the text for no speed you can measure. A sorted array with binary search answers the same queries and is simpler to build and test.
- **Live inserts into a shared trie under load** — You update counts as queries arrive, so rankings move within seconds. Writers lock nodes, and readers on those prefixes wait behind them. Build a read-only trie offline, swap it in atomically and alert on rebuild age.
- **Exact-prefix walk behind a typo-prone box** — Your users mistype the second character of a query. The walk follows the wrong edge into the wrong subtree, so every suggestion is wrong or empty. Put fuzzy matching or a spell-corrector in front of the trie.

## Use cases
<!--meta block=usecases-->

- **Typeahead on every keystroke** — Your search box must answer each keystroke in a few milliseconds over millions of past queries. Cached completions at each node make each answer one read. Rebuild them from query counts with a [top-k](../../../designs/top-k.md) job, swap atomically and alert on rebuild age.
- **Request routing by URL path** — Your gateway picks a handler by the longest stored path prefix. A path trie finds it in one walk, and keeping the last matching node gives the most specific route. See [API routing](../routing/api-routing.md).
- **IP forwarding tables** — Your router matches each destination address against stored IP ranges. A bitwise trie walks the address bits and returns the longest matching range, so lookup cost is the address length and does not grow as routes are added.
- **Prefix search over map cells** — Your service stores locations as [geohash](../routing/geohash.md) strings. Nearby points share leading characters, so finding every point in a cell is the same prefix walk.
- **Spell suggestions from a dictionary** — Your editor suggests words as the user types. Dictionary words share long prefixes, so the trie stores each shared start once. Cache the few best words at each node, or each suggestion reads the whole subtree.
- **A suggestion index too big for one server** — Your trie outgrows one machine. Shard it by the first one or two characters, and replicate hot prefixes.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal trie with insert and top-k autocomplete, counts decide the ranking"
class Node { children = new Map<string, Node>(); count = 0 } // count > 0 ends a stored word
class Trie {
  private root = new Node();
  insert(word: string, count = 1) {
    let node = this.root;
    for (const ch of word) {                  // reuse the shared prefix path
      if (!node.children.has(ch)) node.children.set(ch, new Node());
      node = node.children.get(ch)!;
    }
    node.count += count;
  }
  suggest(prefix: string, k = 3): string[] {
    let node = this.root;
    for (const ch of prefix) {
      const next = node.children.get(ch);
      if (!next) return [];                   // no stored word starts this way
      node = next;
    }
    const found: [string, number][] = [];
    const walk = (n: Node, acc: string) => {
      if (n.count > 0) found.push([acc, n.count]);
      for (const [ch, child] of n.children) walk(child, acc + ch);
    };
    walk(node, prefix);                       // fine for a sketch; cache top-k per node in production
    return found.sort((a, b) => b[1] - a[1]).slice(0, k).map(([w]) => w);
  }
}
// insert("car", 50), ("cat", 80), ("cart", 20) → suggest("ca") is ["cat", "car", "cart"]
```

## In the wild
<!--meta block=wild-->

- **Linux kernel routing table** — level-compressed (LC) trie in `fib_trie.c` since 2.6.13 (2005); finds the longest matching prefix of each destination address. {#wild-linux-fib-trie}
- **Redis radix tree (rax)** — backs streams since 5.0 (2018); indexes stream nodes by their first entry ID, each node a packed block of entries. {#wild-redis-rax}
- **Go httprouter** — since 2013; one radix tree per HTTP method matches request paths and `:param` segments by shared prefix. {#wild-httprouter}
- **OpenSearch completion suggester** — current; the `completion` field keeps an in-memory finite-state transducer (FST), a minimised trie, so each keystroke is one prefix walk. {#wild-opensearch-completion}

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Proximity Search](../../../themes/proximity-search.md) — Look up everything under a prefix by walking one path of a tree. {#fluency-proximity-search}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Inverted Index](./inverted-index.md) — The inverted index answers word-level search that a prefix tree cannot
- [Top-K](../../../designs/top-k.md) — Cache the best few completions at each node, ranked by query counts from a top-k job
- [Geohash](../routing/geohash.md) — A geohash is a prefix-sortable string, so prefix search over cells is the same walk
- [API Routing](../routing/api-routing.md) — Longest-prefix matching on a path trie picks the route for a request URL
- [Sharding](../routing/sharding.md) — Shard the trie by first characters; replicate hot prefixes

**Implemented by**

- [Data & Analytics](../../../capabilities/data-analytics.md) — Managed OpenSearch ships the completion suggester, an in-memory FST for prefix typeahead (mapping-row-10, Managed search and vector search)

<!-- relationships:end -->
