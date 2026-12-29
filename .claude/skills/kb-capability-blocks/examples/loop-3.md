# Fixes from loop 3: `compute` and `databases`

## A vendor's term that the page never explains (MEDIUM, made by a mend)

- **New sentence:** "AWS Lambda stops an Event Function at 30 minutes. It stops a request to a Web Function
  at 15." The limits are right. Both readers asked which of the two their function is.
- **Fix:** "AWS Lambda stops an ordinary function at 30 minutes. A Web Function, its type for HTTP, stops each
  request at 15."

## "Most plans", and the exception has no name (MEDIUM, made by a fix)

- **New sentence:** "Azure Functions sets no maximum on most plans."
- **Fault:** the reader on the one plan with a maximum does not learn that it is theirs.
- **Fix:** "Azure Functions stops a run at 10 minutes on the older Consumption plan and sets no maximum on
  the others."

## "No equivalent" that was out of date (MEDIUM, three cells)

- **Cells:** scale-to-zero relational on Google Cloud and in open source, and open-source database migration.
- **Fix:** a new web search for each such cell. It found AlloyDB Express (preview), Xata and pgloader.

## A cell that names a feature (MEDIUM)

- **Cell:** "read replicas; active geo-replication" for Azure.
- **Fix:** "Azure Database for PostgreSQL read replicas, Azure SQL Database active geo-replication".

## An example that repeats the rule (MEDIUM, two times)

- **Old:** "You request more regional cores and accelerators in the quarter before the launch."
- **Fix:** "A launch in March needs 64 GPUs in one region, and the quota is 8. You file the raise in December.
  The review takes three weeks and grants 32. Two months remain to plan a second region."

## Advice that the page's own numbers contradict (MEDIUM)

- **Sentence:** "Re-run the comparison each time traffic moves by an order of magnitude."
- **Fault:** in the worked example, a rise from 1 to 5 million requests already changes the answer.
- **Fix:** "Re-run the comparison when traffic or prices change", with that rise as the case.
