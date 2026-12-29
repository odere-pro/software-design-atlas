# Fixes from loop 2: `identity` and `resources`

## A sentence that is true on two clouds of three (MEDIUM, made by a fix, three times)

- **New sentence:** "It isolates by default, but a grant on the hierarchy above still reaches inside."
  True on Azure and Google Cloud. On AWS, policies on an organizational unit only cap, and grant nothing.
- **New sentence:** "So the migration plan for all three is blue-green." The same paragraph says that Azure
  moves many resource types.
- **New sentence:** "The Google Cloud quota adjuster asks by itself." Somebody must turn it on first.
- **Mend:** name the clouds, or state the condition. This is the three-cloud test.

## "The same jobs" (HIGH, stayed after the fix)

- **Sentence:** Microsoft Entra ID Governance covers the lifecycle, access review and privileged access. "On
  AWS you configure several services for the same jobs."
- **Fault:** the page's own `mapping` says that elevation for AWS account roles needs partner tools. A
  reader would plan configuration and miss a purchase.
- **Fix:** list the jobs one at a time against the `mapping` rows, and name the job that needs a partner tool.

## A claim that the vendor's own pages dispute (MEDIUM, made by a fix)

- **New sentence:** "On Azure, deleted subscriptions count too." One Microsoft page says so and another
  says the opposite.
- **Fix:** delete it, or tell the reader to check the limit for their agreement type.

## Two things of different scope side by side (MEDIUM)

- **Sentence:** AWS Resource Access Manager shares with another account; "Azure Lighthouse instead" delegates.
- **Fault:** Lighthouse works across tenants. Inside one tenant, Azure uses a role assignment, and the item
  does not name Google Cloud.
- **Fix:** compare the case inside one organization on all three clouds. Then add the case across tenants.

## The audit trail of a second system (MEDIUM)

- **Cell:** "Azure activity log" for the control-plane audit trail, with 90 days.
- **Fault:** changes to users and groups are in the Microsoft Entra audit logs, which are kept 7 or 30 days.
- **Fix:** name both logs in the cell, and both periods where the page gives the period.
