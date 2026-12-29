# Repairs that worked

From the fix rounds of November 2026 on four case studies that are not in the test of this skill. A second agent judged each fault closed. The pages may have
changed since, so read these for the form of the repair and not as facts about a product.

| Page | The fault | The repair | What it shows |
|---|---|---|---|
| `design-distributed-cache` | 1 TB of entries, 5% of 100,000 requests a second are writes, and an entry lives at most one hour. At most 18 GB can be live | The longest life became seven days. The sizing line now shows writes × life, and the note on stale data and the default of dive 5 changed with it | Two requirements that cannot both hold need one decision, then five places in one pass. Today such a change goes to the owner first |
| `bitly` | The store's volume gives 12,000 disk operations a second, and the chosen instance carries about 6,000 without a break | Sizing uses 6,000. The reads that fit, both growth steps and the watch line moved with it | The lowest limit on the path counts. **The repair made a new fault:** the 6,000 had no source key, and "at peak" fell out of the next sentence |
| `design-distributed-cache` | Callers that lose a lock read the database after 200 ms, and a refill can take 2 s | They now retry for up to 2 s, one caller a host, and sizing counts the extra reads | A lock must outlive the work under it, and the wait costs load that sizing must hold. **A later reader found the next fault:** a call must end within 10 ms |
| `design-distributed-cache` | The interface refuses each key that starts with `~`, and the library stores its lock and its copies under such keys | The refusal holds for a key from the caller. The library writes its own | One condition repaired two blocks |
| `instagram` | "608 shards plus replicas" in the stack, 1,240 nodes in the cost | 608 primaries and 608 replicas, 12 and 12 for the second cluster, which gives 1,240 | Write the parts of a total, and the reader can check it |
| `robinhood` | 5 gateway hosts in the stack, 4 addresses in the dive, 1 host at step 1 | "5 hosts, one a standby", and the stack row names the growth step that it shows | Often both numbers are right and the word that joins them is missing |
| `bitly` | Growth step 1 claims each requirement and runs in one zone, and a requirement says that no link is lost | Step 1 now says that it does not meet durability, and that it takes no live links until step 2 | A smaller first step is fine when it says what it does not do |
| `robinhood` | "Answered at the load balancer, up to 100 ms of an order the exchange's" | One sentence with the limit and where it is timed, one with the wait at the exchange | A time limit has a start, an end and an owner for each part |
