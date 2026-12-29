# The usual faults of a comparison page, by block

From two blind reads of all ten pages and the fix rounds on `message-brokers`, `object-stores`,
`relational-databases`, `infrastructure-as-code`, `key-value-stores`, `application-platforms` and
`search-engines`. Look for each of these, also where no finding names one.

## The fact sheet

Answer these for each product. A reader decides on them, and most confirmed faults were a missing
or a wrong answer to one of them.

1. **Who owns it, and who maintains it?** Name the company or the foundation. If one person or one
   company does most of the work, that is a risk to state.
2. **Which license covers the edition that the page tells the reader to run?** State the clause that
   costs something and who it touches.
3. **What does the free edition forbid?** Production use, size, nodes, telemetry, a key to renew.
4. **Who sells it managed?** Name the vendor's own cloud too, or say that nobody does.
5. **Is it alive?** Current major version, end of life, archived, renamed, closed to new customers.
6. **What does the default setup do to the data?** Number of copies, retention, consistency. A
   reader installs the default.
7. **What is the answer to each matrix criterion today?** Look first at each "no" and "only".
8. **Which well-known tool narrows its main cost?** Name it once, for example Litestream for a
   SQLite file with no standby.
9. **Does an add-on that the page recommends run on the managed service that the page recommends?**
   Citus does not run on Amazon RDS.
10. **Which features sit in a paid tier, and in which offer?** Ask it for the self-managed edition, the
    hosted one and the serverless one: they differ. Ask also if a new customer can still buy the tier.

For a column or a card that holds a group, fill a full sheet for each member that the page
recommends by name, and answer questions 1, 2, 5 and 7 for the others.

Then answer one question for the page: **which well-known product will a reader miss?** Search
"<product> alternative" for the current year.

## The choice test

Do this on the finished text, once for each piece of advice in `explain`, `choosing`, `examples` and
`usecases`.

1. **"For Y, use A."** Ask the same of each other contender: does it do Y too? If it does, name it or
   say why it loses.
2. **"Between A and B, choose on Z."** Read the matrix rows and the two cards of A and B. Each
   difference that would change the choice must be in the advice, not only Z. "Choose on license"
   left out that only one of the two tools encrypts its state.
3. **Advice for a group** ("on one cloud", "a managed service", "the open-source ones"). Test it on
   each member by name. "Use your cloud's own templates" fails on Google Cloud, which has none.
4. **A strength that has a price.** "Takes writes in every region" needs what happens when two
   regions write one item. "Fails over by itself" needs what is lost.
5. **The plain cells too.** After the card names a version, read each cell of that product against
   the features of that version, also a cell with no "no" or "only" in it.

## The matrix test

Do this on the finished table, row by row, also on a row that no finding names.

1. **Read the cell against the card of the same product.** A cell that says less undersells it: "ranking
   with one function, and little else" beside a card that lists field weights and dictionaries.
2. **Read a cell for a group against each member.** "No premium" is false for the two members that a
   vendor sells by subscription. Name the exception in the cell.
3. **Two cells that differ must differ in fact.** "Full" for one and "limited to the vendor's regions"
   for the other fails when both run only in their vendor's regions.
4. **Answer each half of the criterion.** "Compliance and residency" needs both. If the cell answers
   one half, a reader rules a product out for no reason.
5. **A cost must count what the row above it adds.** "Low, the image runs anywhere" leaves out the
   database that another row says the platform holds.
6. **Each difference that `description` promises needs a row or a sentence.** If "scaling" is a main
   difference, the page says who adds instances. If no source compares it, take it out of the list.
7. **A new row makes one claim for each product in each group.** One new row and one rewritten row gave three new
   faults. Source each member, or change a cell that is there.
8. **A contender with no column** answers the deciding rows in its card, all of them.

## Rules for new text

- **A page grows by 10% at most.** When a fix needs more, cut a repeat first. Splitting old long
  sentences uses part of the 10%.
- **State a license clause once, in the card.** Elsewhere name the license and the group it touches.
  A complete clause wins over the length of the card, which can then hold up to 8 short sentences.
- **Recommend a new product only when a finding needs one.** It then needs its own fact sheet. One
  sentence states its license, what it is for and its main risk.
- **Name what the page does not compare in one or two sentences**, in `contenders` or `choosing`:
  the product, its license, and the reason it has no column. This answers "why is X missing"
  without a change to the list.
- **A contender with a card and no column** stays so. Name it in one sentence above the table, and put its
  answers to the criteria that decide the choice in its card.
- **State an exception whole, or send the reader to the terms.** A half exception raises the next question:
  "Outside the UK, Azure wants every subscription cancelled" left the UK reader with nothing. Write
  "Azure usually wants every subscription cancelled; read the terms".
- **Never write "with one exception", "the only one" or "neither has"** unless a source counts them.
- **A rule about one product of a group must cover the others.** A sentence on Puppet's license makes
  the reader ask about Chef.
- **Operating advice must fit the managed version too.** "Set the eviction policy" is wrong if the
  managed service sets another default.
- **Give a version once**, in the card, and only when a version is out of support or the page tells
  the reader to install it, or a feature or compatibility depends on it. Prefer "8.4 LTS, because 8.0 reached end of life in April 2026" to a
  list of all versions. Never put a version in the matrix.
- **Do not name a difference without showing it.** "Each has its own query language" needs both names.
- **A feature that a release added this year needs its first version**, above all where the page sends a
  reader who already runs the product.
- **When you advise a replacement, say what it does not do.** Full-text search in place of a LIKE scan
  no longer finds text inside a word.
- **When the fact sheets find more than 10% allows,** keep what changes the choice: first a false
  claim, then a condition, then a cost. Drop a true detail that changes nothing. Put the rest in the report.
- **State each cost with its size.** If a fix adds a second copy, a node or a license, add what it
  costs in the same example.

## Where they are

| Block | Share of faults | What is usually wrong |
|---|--:|---|
| `explain` | 33% | A rule stated for "every product" that one product breaks; an example with one unit or condition left out |
| `matrix` | 20% | A cell that is out of date; one column that hides two products; "No" where the product has a partial answer |
| `choosing` | about 20% | Advice with its condition left out; a reason to leave the default that the default also meets |
| `contenders` | about 15% | No license, owner or managed offer; a license clause that is named and not stated |
| `examples`, `usecases`, relation notes | the rest | The old version of a fact that another block already states correctly |

## The nine faults

1. **An absolute that one contender breaks.** "Every contender delivers at least once", but
   NATS core does not. Test each "every", "all", "only", "none", "never" and "nearly all" against
   each matrix column. Name the exception, or write the number: "five of the six".
2. **A cell that is false or out of date.** Products add features each year. "No" and "only" cells
   go false first: LDAP support, SAML support, S3 access, private networks, Docker images.
3. **A shared column or a shared card that hides a difference.** "Kafka / Redpanda" and "Your
   cloud's own" hold several products. A cell must say which product the fact is true for.
4. **Advice that fails as written.** "Run one server per cluster" is a single point of failure.
   "Pick a log for replay" fails when the default retention is seven days. State the condition
   in the same sentence or the next one.
5. **The walk contradicts the matrix.** `choosing` says that you must leave the cloud queue for
   replay, and the matrix shows a cloud queue with replay. Read each "leave X when" against the
   cells of X.
6. **A clause named and not stated.** "Read that clause" without what it forbids. Say what the
   license forbids and who that touches.
7. **A half-told offer.** Every self-run product has a managed offer or has none: say which, and
   from whom. A product that the page recommends must have a card, or one sentence that says why
   it has none.
8. **A default that loses data or money.** "Replication set per volume" is true, and the default is one
   copy. Say what the reader gets with no setting.
9. **A table row that answers its own question two ways.** The row says "not a client mount", and one
   cell counts a client mount. Read each cell against the words of its criterion.

## What two more rounds on six pages found

Each form below was a confirmed fault on a page that had been fixed two or three times.

1. **Two equal cells that hide a difference.** Read cells with the same words against the vendor's page of each.
2. **A feature named for one product makes a silent neighbour read as "no".** Answer the same point in each cell of the row.
3. **"Same as X" goes false when a managed service adds what the engine lacks.** Say who adds it.
4. **A feature credited to a service that only its top plan, one region type or one setup has.** Name the plan, the plugin or the setup step.
5. **A compatible API listed as if it ran the engine.** Say "a compatible API" and what it lacks.
6. **A free offer with no unit.** An exit waiver can cover one service or the whole account, has a time limit, and can differ by country.
7. **A bill with one part missing.** Read the vendor's billing page to its end: cluster fee, storage, transfer, hourly tier.
8. **"Managed" that hides who switches on failover.** Say if a second node is the default or an option.
9. **A guarantee that holds for data and not for metadata,** or for one bucket type and not for the other.
10. **A sketch or a repair job that overwrites newer data.** Run it in your head with one write during the copy.
11. **A preview or a check with no word on what it compares.** Say which state it reads by default.
12. **An example with no service, load or data size.** Give it all three, and make the sum come out.
13. **Two supported versions with no word on which to start on.** Name one, and the case for the other.
14. **A vendor's internal name for a generation or a tier.** Define it, or say what it does.
15. **A sentence with an unclear subject after another product.** Repeat the product's name.

Two rules follow for the person who fixes:

- **A fix that a checker suggests is a new claim.** Two of them were wrong. Open the source before you use it.
- **An absolute hides in advice too.** "So across clouds you run the nodes yourself" was false: one vendor sells it. Search
  for the vendor that does it before you write that the reader must do it.

## Faults that a fix makes

- **One changed word that changes a condition.** "Stop using the old cloud" became "the old store". Azure
  waives its exit fee only for a customer who leaves Azure. This was the one CRITICAL fault.
- **An edition described from its feature list.** The free edition had a license that bars production.
- **An old name.** The repository of a fork had a new name since August. Open the repository and read
  the name it has now.
- **"Cannot self-host" from memory.** A release two months old made it false.

- **A claim made narrower, and the gap left open.** The writer added "with retention set" and did
  not say what the cap is. The next reader found that.
- **A new product fact from memory.** Each new name, number or version needs a source, the same as
  an old one.
- **The first sentence changed and the last one not.** Read the paragraph to its end.
