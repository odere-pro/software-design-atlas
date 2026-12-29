# The sweep: eleven tests for text that nobody has complained about

In loop 1 the writers removed all 22 faults they were given, and new readers still found 20 more. Most of
the 20 fail one of the first seven tests. Tests 8 and 9 come from loop 2: most of the faults that a fix
made there fail one of them. Loop 3 left 11, and 9 of them fail test 1, 3 or 6, so those three got stricter. Tests 10 and 11 come from
the read after round A: 6 of its 8 faults fail one of them. Go through the page once for each test. Write each failure down first,
then fix them together.

1. **The row test (`mapping`).** Split the row name into its jobs: "alert rules **and** routing",
   "search **and** vector search". Each cell must cover each job, or say which one it covers. A cell of
   the open-source column must do the same job as the managed cells, not a job beside it: a scheduler is
   not an extract tool. Each cell names a product, not only a feature: "read replicas" does not say of which
   database. Search the web again for each cell that says "no equivalent": three of them were wrong in loop 3.
2. **The advice test (`explain`, `choosing`, `usecases`).** Each kind of product that the page
   recommends must have a row in `mapping`. If the page says "take a bundled platform" and no row names
   one, add the row at the end of the table. The reverse holds too: if a cell says that a product is
   **not** the thing, name the product of that cloud that is.
3. **The "it differs" test (`portability`).** An item that says "differs by provider" must give one real
   case: two named providers and the two values, with a source. "Alert defaults differ" helps nobody.
   One case is enough; do not make a table.
   An item that says "on most plans" must name the plan that is the exception. If a limit depends on a
   vendor's own term, say in a few words what the term means, or use the plain word.
4. **The remedy test (`explain` costs, `choosing`, `portability`).** Read each remedy against the cost it
   is paired with. Does it remove that cost, or another one? "Run both for a month" does not keep a
   comparison across years.
5. **The scale test.** For each piece of advice, ask what happens with two instances, two writers or two
   regions. If the advice then fails, name the condition in the same item.
6. **The number test.** Each figure in advice needs its basis: "ten times cheaper" than what, and with
   which costs counted? With no source, delete the figure and keep the direction. Each good and bad
   example needs a situation with a number or a named choice, and what follows. Write that number or name
   in the log for each example; an example with neither fails. Then compute the page's advice with the
   page's own worked numbers: "re-run it at ten times the traffic" was wrong where a fivefold rise was enough.
7. **The promise test (frontmatter `description`, sentence under the title, `relationships`).** Does the
   page deliver what this line promises? A line that says "and what each cloud charges" needs the
   charges. Change the line, not the page. These lines have no block, so they are easy to miss.
8. **The three-cloud test (each block).** For each sentence that names no provider, or that says "for all
   three" or "the same jobs", check the claim on AWS, Azure and Google Cloud one at a time. A grant on the
   hierarchy reaches inside on Azure and Google Cloud, not on AWS. If one cloud breaks it, name the
   clouds for which it holds. Compare the sentence with the `mapping` row for that job too: if the cell says "partner
   tools", the sentence cannot say that the cloud's own services do it.
9. **The like-for-like test (`mapping`, `portability`).** Things that stand side by side must have the same
   scope and do the same job. A share with another account of the same company is not a delegation to
   another tenant. When an item names two clouds, say what the third does.
10. **The default test (`capabilities`, `mapping`, `portability`).** For each limit, feature and charge, ask
   which mode or plan it holds for, and what a reader gets who changes no setting. Say the default beside the
   maximum: Azure Functions has no maximum on most plans, but it stops a run at 30 minutes until you raise the
   setting. Say what the default leaves out: a change feed that skips deletes by default keeps a search index
   wrong. For a charge, say whether the reader pays for what they reserve or for what they use.
11. **The own-choice test (`mapping`).** Take the page's own default choice through each row. If the page says "start with the
   managed relational engine", the change stream row must say how that engine does it. A product that stands in
   two rows must have the same role in both: if a Google Cloud project is the boundary in row 1, it cannot also
   be the container inside the boundary in row 3.

Two more things that readers file often:

- **An idiom, a joke or a figure of speech:** "walks the whole shape", "pay the friction", "quietly stops
  being demanded", "the grants land". Say the plain thing. One such phrase holds English at 4, and one
  that hides the meaning holds it at 3.
- **A superlative or an "each":** see the three patterns in [faults-by-block.md](faults-by-block.md).

A fix from the sweep follows the same rules as any other fix. In round A the three faults that writers made
all came from a sweep change with no source that said it. So open the source first, and delete a claim before you add one: a source, every place, the smallest change.
To make room, cut a sentence that repeats another block. Do not cut a fact that stands only once.
