# The usual faults of a case study, and nine tests that find them

From the reviews of November 2026: 225 accuracy faults at MEDIUM or above on 32 pages before they were rewritten, 85 in the first
review of the new text, and the fresh reviews of four pages after that. The deep dives held 45% of the first group and 59% of the second. Sizing
held about 20% of each. The eight pages of the test are not in these counts, and no example below comes from them.

Go through the page once for each test. Tests 1 to 3 find contradictions, 4 to 7 find a design that fails, 8 and 9 find the rest.

| Test | Do this | A fault that it finds |
|---|---|---|
| **1. The sum** | Do each sum of `sizing` with its units, then each figure that uses it: nodes, quota, cost, watch line. Ask if each input is the right one | A queue that alerts fill was sized on removals, an input 80 times too high. An instance carries 6,000 operations a second, and the page used the 12,000 of its disk |
| **2. The two places** | Take each figure that `D facts` prints. Read its places side by side | 5 hosts in the stack, 4 in the dive, 1 in growth step 1, and no word that one is a standby. Thumbnails of 45 GB in sizing and 75 GB in a dive |
| **3. The two requirements** | Hold each pair of requirements against each other with numbers | 5,000 writes a second and a life of one hour give at most 18 GB, and the page asks for 1 TB |
| **4. The walk** | Follow each call: does the entity hold each field, does the key allow the read, does the next call get the id that it needs? | The client must sync a chat that it never heard of. A filter by status uses an index with no status in it, so it reads far more rows than it returns |
| **5. The failure** | For each mechanism: a retry, a crash between two steps, a lost node, two calls at once, a late message. Does the requirement still hold? | A sweeper frees stock of an order that is confirmed. Callers that lose a lock wait 200 ms, and the work under it takes 2 s |
| **6. The clock** | Add up each timeout, poll, lease and window on the path of a time limit | A rule that runs each 60 s cannot meet an alert within 60 s. Two windows of 100 ms on one path break a budget of 200 ms |
| **7. The hot spot and the limit** | Find the busiest key, partition, connection and single host. Compare it with the limit of the product that `build` names, in its default setting | A counter item that each request reads. A content network with a default of 250,000 requests a second, for a page that needs 600,000 |
| **8. The step** | Read `growth` from step 1. Does each step meet what it claims, does its trigger agree with `sizing`, is the last step the board? | Step 1 claims each requirement and runs in one zone, where a requirement says that nothing is lost |
| **9. The small blocks** | Hold `explain`, `examples`, `usecases`, `tradeoffs`, `levels`, the figures and each relation note against the dives | A good example that the design rejects. A note that names replicas, and the design has none. A board with no arrow for a call that the prose makes |

## By block

| Block | Look for | The small repair |
|---|---|---|
| `requirements` | A time limit with no start point; two targets that cannot both hold | Name where the clock starts and stops. A changed target is a question for the owner |
| `sizing` | A total with no label, a chain of sums joined by "each", an input with no "(assumed)" or source | Name the total. One sentence for each sum. Mark the input |
| `entities` | A field that a dive reads and no entity has; a set that no block says how to rebuild | Add the field to its line, or cut the dive's use of it |
| `interface` | A call that cannot give what the dive needs; a client feature that does not work with the call (EventSource sends no body and only GET) | Change the call or the dive, never leave both |
| `architecture` | A part that serves no requirement; a trace line that names the wrong part | Correct the line. A part to drop is a question for the owner |
| `deepdives` | "Rejected: X" with a reason that also hits the chosen option; a mechanism named and not explained | Give the reason that separates the two |
| `build` | A service with no open alternative; a size that differs from `sizing`; a cost that does not add up | Copy the size from `sizing`; do the total again |
| `tradeoffs` | A cost filed as a gain; a lead that names another flaw than the dives show | Move or reword the item |
| `explain` | An example that uses a simpler mechanism than the design | Follow the design, in fewer steps |

## The faults that a fix makes

- **A new number with no home.** A repair brings in a limit that no source and no other block has. Source it, or do the repair without a number.
- **The words that limit a claim are cut to save room:** "at peak", "at step 1", "assumed". They cost three words and they carry the truth.
- **One place is changed and four are not.** The relation notes and the labels of a figure are the usual ones that stay.
- **A repair of one failure opens the next one.** A longer lock makes the losers wait longer than their own time limit. Do test 5 and test 6 again on
  the changed mechanism.
- **A trim takes a required part.** In November a cut to fit the size limit removed the open alternative beside each service.

## From the test of December 2026

Round 1 on the six test pages: the fixes closed 62 of 65 given faults and made 15 new ones, 1 at HIGH. Most of the 15 stood in a mechanism that the fix
added. These rules come from the test pages, so they are tuned to them.

- **A new mechanism is the last repair, not the first.** For a missing failure case, first state what the design does and what it does not meet. Add a
  queue, a worker, a job, a lease or a limit only when a requirement fails without it.
- **An added mechanism is a new dive in small.** Do tests 4 to 7 on it before you leave it. Check its capacity against the peak in `sizing`, and where its state
  lives after a restart. Check who counts its failures, what a retry replays, and which alarm still fires. A worker at 1 ms a send clears 1,000 records a second, and the page had 9,000.
- **A retry needs a bound, and the text says what goes on meanwhile.** A retry with no end that blocks a shared loop stops every user of the loop.
- **A design that cannot meet a requirement in one failure case states the miss.** It does so in the dive and in `tradeoffs`, with the time that the case takes. The
  requirement stays, and the report asks the owner. Do not invent a mechanism to hide the miss.
- **A changed count moves its alarm.** When hosts, shards or a spare change, do the watch line again: the alarm must fire before the spare is gone.
- **A cut bullet leaves pointers.** After a cut, search the heading of the dive, the trace in `architecture` and the examples for a word that sent the reader to it.
- **A split sentence can move a "then", "after" or "it" to the wrong event.** Read the two new sentences against the sum that they quote.
- **A tool does what its own page says.** A copy command that writes a local file sends nothing to another host. Name the step that does.
- **A new call argument, field or error** is allowed only when a confirmed fault cannot close without it. Add it in `interface`, `entities`, the dive and the board
  in one pass, and list it in the report for the owner.

Round 2 ran on five of the pages. The fixes closed 32 of 33 given faults and made 7 new ones, all MEDIUM. Five of the 7 stood on one page that again added parts.

- **A reworded claim has copies.** When a dive stops saying "sells twice", search `explain`, `examples` and `usecases` for the old claim in other words.
- **"Only one runs" is a claim about the platform.** Name what stops the second copy, or say what a second copy does. Schedulers start a new task before the old one stops.
- **A second loop needs its own watch line.** When work moves out of a watched queue, the old alarm no longer sees it stall.
- **A rate that you add meets the time target in the worst case on the page.** Show that case as a sum, not only the case that you had in mind.
- **Each end of a range has a sum.** "24 hours to 43" with one sum that gives 35 is a new fault.
- **What a product does in the middle of an operation needs its page.** With no source, say what the design does when the call fails, and cut the guess.
- **A moved sentence moves its pointers.** A line that cites "(dive 2)" must follow the sentence to dive 1.

## Repair by sentence

The rule after two rounds, on the owner's order of 2026-12-26. It replaces "the last repair" above: in a fix round, a fix adds no part at all.

1. **Find the sentence that is wrong, and cut or correct that sentence.** A fault is closed when no sentence on the page says the false thing.
2. **Add no component, queue, loop, job, field, call argument or limit.** When a fault cannot close without one, write one sentence that says what the design
   does not cover, and put the fault in the report as a question for the owner.
3. **A missing failure case gets one sentence** in its dive: what happens, and which requirement it touches. A missing number gets its sum, or the words
   "a load test sets it".
4. **Fix each LOW finding that costs one sentence:** a term with no explanation, an "it" with two nouns, a pointer to the wrong dive, a note in place of a
   sentence, an arrow with no label. One LOW finding holds a dimension at 4.
5. **Read your new sentence as a stranger.** It needs a subject, the unit of each number and the noun behind each number.
6. **A cut for room gets the same check as an added sentence.** Two of the three new faults of round 3 came from cuts: a condition fell out of the watch
   line, and the reasons of two components went with a cut phrase. Before a cut, write down each condition, number, reason and pointer in the cut words, and find
   where the page still says it. If no other place does, choose another cut. List each cut in the log, so that the checker reads it too.

