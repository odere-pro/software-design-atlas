# Real fixes: conways-law and redundancy

Loop 1, 2026-12-23. The score went from 3.50 to 3.83. All 24 confirmed faults were removed, and new
readers then found 6.

## A right move with a wrong reason (`redundancy`, `applying`)

- **Fault:** "Two sites cannot form a majority after a cut." With 3 voters, a cut leaves 2 on one side,
  and 2 is a majority.
- **After:** "With voters in only two sites, the loss of the site that holds more of them removes the
  majority."
- **Why it works:** the advice, three domains or a small witness, was right and stays.

## Two remedies listed as equals (`redundancy`, `overreach`)

- **Fault:** "a majority quorum, a fencing token, or an agreed window of writes" as three answers to
  "who decides". A fencing token does not choose a leader. It lets storage reject the old one.
- **After:** the quorum answers the question, the token is added to it, and the rule for a system with
  no quorum is given. The term is explained in the same sentence and links its page.

## Half of a study (`conways-law`, `wild`)

- **Fault:** "across 142 studies, open software projects mostly did not mirror their organisation".
  Most of the studies were about firms, where the effect is common.
- **After:** "Mirroring is common in firms and industries, not in open collaborative projects (142
  studies)."
- **How:** read the abstract, not a summary of it.

## The page's own bad case passed its test (`conways-law`, found by the sweep)

- **Fault:** the closing test asked if the code that a change touches matches the people who must
  agree. Three layer teams that all own a part pass that test, and they are the page's bad example.
- **After:** "for a typical change, does one team own all the code that it touches?"
- **How:** apply each test to the bad examples of the page. Each must fail.

## A fix that made a new fault (`conways-law`, found by the recheck)

- **The fix:** "Where common changes rarely cross a boundary, a stable contract is enough. Otherwise,
  move the boundary."
- **New fault:** which boundary, the team's or the code's? The item warns about moving teams.
- **After:** "Change the org only where a stable contract cannot keep common changes inside one team."

## Faults that the fix left, and that made new rules

- "A stable contract was enough at each boundary that common changes rarely crossed": two ways to join
  the words. The writer wrote it and did not see it.
- "Ask which is wrong" in `overreach`: a test with no sign that decides.
- "Independent failures multiply": an everyday word in a technical sense.
