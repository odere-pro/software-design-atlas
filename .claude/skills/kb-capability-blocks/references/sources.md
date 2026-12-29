# Sources for a product fact

A product fact is a name, a limit, a price, a status, a date, a default, a scope, or "no
equivalent". Each one that you write or change needs a source that you opened in this session.

## What counts

| Fact | Source that settles it |
|---|---|
| Name, feature, scope, default | The vendor's current documentation page for that service |
| Limit or quota | The vendor's quotas page. Limits change: write the rule, and the number only if the page needs it |
| Retired, renamed, closed to new customers | The vendor's lifecycle page, release notes or documentation history |
| Preview or generally available | The documentation page itself, or the release notes. A launch blog is out of date after the launch |
| Service level | The vendor's service level agreement |
| Open-source behaviour | The project's own documentation or its repository |
| Licence of an open-source project | The `LICENSE` file or the project's own announcement |

Not a source: your memory, a search snippet you did not open, a question-and-answer site, a
comparison blog, or this knowledge base.

## How to check

1. Search with product words only. Never put the name of this project or a person in a query.
2. Open the page. Find the sentence that states the fact. Read the sentences beside it for a
   condition: a region, a tier, a preview.
3. **For "no equivalent":** search the vendor's documentation for the job, not for the rival's
   product name. Use two different wordings. If you find nothing, the cell can stay.
4. **For a claim about all three clouds:** open one page for each cloud. Two of three is not all.
5. If two pages of one vendor disagree, use the documentation page over the blog, and the newer
   date over the older. If two documentation pages disagree and neither is clearly newer, the fact is not
   settled: do not state it. Leave it out, or tell the reader what to check and where.
6. **A rename needs two looks.** A new product built on an old one is not a new name for it. Read the
   vendor's page of the old product: if it now carries the new name, write "New, formerly Old".
7. If no source settles the fact, narrow the claim to what the source does say, or remove it.
   Never replace one unsure name with another.

## The source list

Write one row for each fact in the source list, a JSON file:

```json
{ "page": "networking", "facts": [
  { "place": "mapping-row-21", "fact": "what the page now says, in a few words",
    "url": "https://…", "read": "2026-12-23", "says": "the point the source makes, in your words" } ] }
```

`read` is the date on which you opened the page. The page itself carries no link: the source list
goes into the commit or beside the review data.
