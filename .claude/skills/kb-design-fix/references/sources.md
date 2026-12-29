# Sources for a product fact on a case study

A product fact is a name, a limit, a default, a price, a version or "it cannot". Each one that you write or change needs a page of the
vendor or the project that you opened in this session. Your memory, a search result that you did not open, a comparison blog and this
knowledge base are not sources.

| Fact | What settles it |
|---|---|
| A limit or quota | The quota page of the service. Read if it is a default that support can raise, and per what: account, region, table, shard |
| A price | The price page or the price list of the vendor, with the region. The page says "as of yyyy-mm", so a new price changes the whole cost group or nothing |
| What an instance carries | The instance page: network, disk operations and memory are separate limits. The lowest one counts, not the burst value |
| A default | The configuration reference of the version that `build` names. The page must work with the default, or say what to set |
| How a protocol or an algorithm behaves | The standard, the paper, or the documentation of the project |
| A capacity figure of a self-run system | A benchmark with its machine and its data size. State it as an example, never as a law |

1. **Search with product words only.** Never put the name of this project or a person in a query.
2. **Read the sentences beside the fact** for a condition: a region, a mode, a size.
3. **A key such as `(ddb-partition-write)` names a figure that was sourced in November 2026.** The list is not in the repository. Check the figure
   again at the vendor when a fault touches it, and leave the key.
4. **An assumed input is honest.** "(assumed)" is right for the behaviour of users. It is not right for what a product does.
5. **No source: remove the fact.** If the design needs a number, say how the builder measures it: "a load test sets the node count".
6. **Record each source** in the report: the fact, the link, the date you opened it, and what it says in your words. The page carries no link.
