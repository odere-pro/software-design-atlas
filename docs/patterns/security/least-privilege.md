---
title: Least Privilege
description: "Every component gets the minimum access it needs, no more"
area: security
owner: Oleksandr Derechei
tags: [security, access-control, isolation]
status: stable
aliases: [PoLP, principle of least privilege, POLA, principle of least authority, minimal privilege, least access, need-to-know access]
solves: [one leaked API key gave an attacker everything we own, every service runs with the same admin credentials because that was the quickest way to ship, our CI job can deploy to production and also read every customer database, nobody can tell me why this role has these permissions or whether anyone still needs them, a compromised container reached services it had no business touching]
asks: [How do I cut an IAM role down to only the actions and buckets that its job really uses?, "What is the security rule called that gives each account only the rights its task needs, for a short time?", "How much should each program or person be allowed to do, so that a stolen password causes little damage?", How do I scope service account policies and short-lived tokens in our pipeline to shrink a leak's blast radius?]
---

# Least Privilege

Every identity, service, and process is granted only the access its current task requires. Nothing is broader or inherited, and nothing is left standing once the task is done.

## What it is
<!--meta block=description-->

Least privilege is a rule you apply to every identity, not a part you install. Each person, service account, CI job or API call holds only the permissions its current task needs, scoped narrowly and held briefly. It fixes the habit of copying an admin policy because that is quicker than listing needed actions, so permissions pile up. It does not stop a compromise; it bounds the blast radius, so a leaked read-one-bucket token exposes that bucket, not every system.

## Explained
<!--meta block=explain-->

Scope every grant on three axes: the actions the task needs, the narrowest target, and the shortest lifetime. This does not stop a component from being compromised. It limits what a compromised one can do. Choose it over a broad shared role when a leaked credential would otherwise reach everything. Copying an admin policy is quick, but permissions then pile up and are never trimmed.

- **Finding the minimum.** You learn it by trial; start with nothing and add what the access logs show was denied.
- **Creep.** Needs change, so review grants on a schedule or broad access returns.
- **Friction.** Very fine scoping pushes engineers to ask for broad grants; make narrow scopes easy to request.
- **Role sprawl.** Many roles must be tested and kept in sync; generate them from a short template.

**Example.** A build job uploads reports to one storage bucket, and its token leaks in a public build log. A broad admin token can read and delete all 120 buckets, including the backups. A token scoped to write on reports-bucket and expiring after 5 minutes can touch one bucket. The attacker finds the log 10 minutes later, when the token has expired. The cost: on its first run the narrow job fails because it also needs to list the bucket. You see the denied list action in the logs, add that one permission, and rerun.

## How it works
<!--meta block=structure-->

```mermaid caption="What does a stolen credential get an attacker? Only step 4 — the one bucket the task named — because step 5 was never granted and the grant issued at step 3 expires on its own."
flowchart LR
    Task["Job with one task to do"]
    Pol[("Policy: what this task needs")]
    subgraph Grant["One task, one narrow grant"]
        Br["Credential broker"]
        Cred["Scoped credential, short lifetime"]
    end
    R1["Reports bucket"]
    R2["User database"]
    Task -->|"1 ask for access for this task"| Br
    Pol -->|"2 the exact actions it needs"| Br
    Br -->|"3 issue write on that bucket, expiring in minutes"| Cred
    Cred -->|"4 inside the scope: allowed until it expires"| R1
    Cred -->|"5 outside the scope: always denied"| R2
```

## Variations
<!--meta block=variations-->

- **[Authorization Enforcer (role-based access control, RBAC)](./authorization-enforcer.md)** — Collapse individual permissions into roles, then grant each role only what its job needs. This is a common way to enforce least privilege.
- **[Valet Key](../distributed/routing/valet-key.md)** — Issue a scoped, time-boxed credential for one operation instead of a long-lived, broad one — least privilege applied directly to the credential. HashiCorp Vault dynamic secrets broker such credentials.
- **Just-in-time elevation** — Grant a higher privilege only for the duration of a specific task, then revoke it automatically. Microsoft Entra Privileged Identity Management and Google Cloud Privileged Access Manager run it.
- **Attribute-based access control (ABAC)** — Evaluate fine-grained conditions at the moment of the request, such as resource owner, time of day or request origin. The grant then fits the exact context instead of a fixed role.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Shrinks the blast radius** of any single compromised credential, token, or component.
- **Limits lateral movement** even after an attacker gets an initial foothold.
- **Makes audits and compliance reviews tractable** — every grant maps to an explicit, statable need.
- **Forces access decisions** to be explicit instead of relying on ambient, inherited trust.

### Cons
<!--meta polarity=con-->

- **Requires ongoing upkeep** — needs shift as systems evolve, and privilege creep returns the moment reviews lapse.
- **Finding the true minimum access** for a task is hard and is often discovered by trial, error, and a broken deploy.
- **Very fine scoping adds friction**, and engineers start asking for broad, convenient grants.
- **Multiplies the number** of roles and policies that must be defined, tested, and kept in sync.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You are provisioning any identity** — human, service account, or CI job — that will hold credentials or a token.
- **A breach of one component must not cascade** into access over everything else.
- **Compliance or audit requires a clear**, defensible mapping between each grant and a real need.

### Avoid when
<!--meta polarity=avoid-->

- **One trusted operator needs audited**, time-boxed emergency access. Keep a logged break-glass path outside normal scoping, since a broad but logged account beats a lockout mid-incident.
- **The system holds nothing sensitive** and scoping access would slow delivery without reducing any real risk.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Scope a build job token to one bucket and five minutes** — The job only uploads reports. Its token grants write on one bucket and expires after 5 minutes. When the token leaks in a public build log, the attacker finds it 10 minutes later, already expired.
- **Start from nothing and add what the logs deny** — Grant the new job only its one write and run it. When it fails on a denied list action, add that one permission from the access logs and rerun. You pay one failed run, and every grant left maps to a need you saw.
- **Hand out a one-object link instead of a standing credential** — A client downloads one file. Give it a short-lived signed URL for that file, as a [valet key](../distributed/routing/valet-key.md). A leaked link reaches one object until it expires. A long-lived, broad storage key in the same leak would reach every object for as long as it stays valid.
- **Elevate just in time, then revoke** — An operator needs admin rights for one task. Grant them for that task only, and revoke the grant automatically when the task ends. No standing admin access sits in an account waiting to be stolen.

### Bad
<!--meta polarity=bad-->

- **Copy the admin policy onto a new service account** — Copying a policy is quicker than listing the needed actions. The new account then starts with everything. One compromised component then reaches every resource the policy covers. An attacker with a foothold moves sideways freely, because nothing bounds the account.
- **Scope once and never review** — The grants fit on the day you wrote them. Needs shift as the system changes, new permissions pile on and none are trimmed. An audit then finds grants that map to no stated need.
- **Scope so finely that every task needs a ticket** — Each narrow role needs its own slow request. Engineers then ask for one broad, convenient grant instead. The friction defeats the goal: broad grants come back. Make narrow scopes easy to request, and generate roles from a short template.
- **Leave no break-glass path for incidents** — Strict scoping with no exception locks a trusted operator out in the middle of an outage. Keep a logged, time-boxed break-glass account outside normal scoping. A broad but logged account costs less than a lockout mid-incident.

## Use cases
<!--meta block=usecases-->

- **Provisioning any identity that holds a token** — You create a person, a service account or a CI job that will carry credentials. Scope it to its task from the start, because trimming a broad grant later rarely happens.
- **Containing a breach to one component** — One compromised service must not reach everything else. Narrow access per component bounds lateral movement, and each grant becomes one layer of [defense in depth](../../principles/defense-in-depth.md).
- **Passing an audit that asks why each grant exists** — Compliance requires a mapping from every permission to a real need. Explicit, narrow grants, reviewed on a schedule, make that mapping a list you can read, not an investigation.
- **Running code you do not trust** — A grader runs submitted code, as in [LeetCode](../../designs/leetcode.md), or an agent runs tools. Give it only the paths and hosts its task needs, as [agent sandboxing](agent-sandboxing.md) does, so hostile code reaches those and nothing more.
- **Sharing one object with an outside client** — A user needs to fetch one file. A short-lived, single-object signed URL, as in [Dropbox](../../designs/dropbox.md), limits a leaked link to that file until it expires.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a scoped, expiring credential"
interface Permission { resource: string; actions: string[] }

class ScopedCredential {
  private constructor(
    private readonly permissions: readonly Permission[],
    private readonly expiresAt: number,
  ) {}

  // Only the broker calls this, after it checked the request against the task's policy.
  // It grants exactly the actions passed in, nothing implied or inherited.
  static issue(actions: string[], resource: string, ttlMs = 5 * 60_000): ScopedCredential {
    return new ScopedCredential([{ resource, actions: [...actions] }], Date.now() + ttlMs);
  }

  can(action: string, resource: string): boolean {
    if (Date.now() > this.expiresAt) return false; // expired grants deny by default
    return this.permissions.some(
      (p) => p.resource === resource && p.actions.includes(action),
    );
  }
}

// A build job that only writes reports gets exactly that, nothing else.
const token = ScopedCredential.issue(["write"], "reports-bucket");
token.can("write", "reports-bucket");  // true
token.can("delete", "reports-bucket"); // false: never granted
token.can("write", "users-table");     // false: different resource
```

## In the wild
<!--meta block=wild-->

- **OpenBSD pledge** — since 5.9 (2016); `pledge(2)` restricts a process to named promises (`stdio`, `rpath`) it cannot widen. A call outside them aborts it with SIGABRT. {#wild-openbsd-pledge}
- **Linux capabilities** — since kernel 2.2; `capabilities(7)` splits root into units. A daemon holding only `CAP_NET_BIND_SERVICE` binds ports below 1024 with no other root power. {#wild-linux-capabilities}
- **AWS STS** — generally available; `AssumeRole` issues short-lived credentials in place of long-lived access keys. A session policy narrows the role to the current task. {#wild-aws-sts}
- **Kubernetes RBAC** — generally available since 1.8 (2017); a namespaced Role bound to one ServiceAccount gives a workload only the resources it uses. {#wild-kubernetes-rbac}
- **GitHub Actions OpenID Connect (OIDC)** — generally available 2021. A job trades its signed token for short-lived cloud credentials, so no stored cloud key can leak. {#wild-github-actions-oidc}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Credential / session lifetime (time to live (TTL))** — How long a granted credential stays valid before it must be re-issued. A shorter lifetime shortens the time a leaked token works. A longer one means fewer re-issues, but a leaked token works for longer. AWS STS `AssumeRole` takes `DurationSeconds` from 15 minutes to 12 hours, so a 5-minute token needs another issuer.
- **Grant scope granularity** — How narrowly each grant enumerates the exact resources and actions a task needs, versus a broad wildcard. Tighter scoping shrinks blast radius; too tight multiplies the policies to maintain and adds friction.
- **Just-in-time elevation window** — For privileges granted only for a specific task, how long the elevation is held before automatic revocation. It bounds how long standing admin access exists to be stolen.
- **Least-privilege grant review cadence** — How often you re-examine standing grants and prune unused ones. The interval caps how stale the grant set can get.

### Signals to watch
<!--meta polarity=signal-->

- **Dormant / unused permissions** — Permissions granted but not exercised within a window. AWS IAM last-accessed data, IAM Access Analyzer unused-access findings and Google Cloud IAM role recommendations show them. An unused grant adds blast radius with no benefit, so it is a removal candidate unless it is a deliberate break-glass or recovery path.
- **Count of long-lived standing credentials** — Inventory of non-expiring keys and broad roles still in circulation. A rising count is the measurable form of privilege sprawl.
- **Credential age / time since last rotation** — How old the oldest active credentials are. Old, unrotated secrets are the likeliest to leak and the most damaging.
- **Elevation / break-glass request rate** — How often identities need to step up to a higher privilege. A high rate signals that baseline grants are too tight. A rate of zero on a sensitive system may mean that people use standing broad access instead.

### Failure modes under load
<!--meta polarity=failure-->

- **Privilege creep** — Grants accumulate as tasks change and are never trimmed back. Each identity's blast radius grows unseen until an audit or incident shows it.
- **Under-scoping breaks a task at runtime** — The minimum was guessed too narrow, so a job hits a missing permission mid-run and fails. An OpenBSD process that misses a pledge promise aborts unless it pledged `error`, which returns the "function not implemented" error (ENOSYS) instead. The denied action in the logs names the one permission to add; add that one, never a wildcard.
- **Leaked long-lived broad credential** — A single non-expiring key carrying an inherited org-wide role is compromised. It was never scoped or time-boxed, so the attacker moves from one system to all the others.
- **Scoping friction defeats the control** — Teams find narrow policies tedious and copy a broad admin policy, so the control exists only on paper.
- **Expiry mid-task or issuer outage** — Short TTLs make long jobs and the renewal path a dependency. A job that outlives its token without renewing it fails, and an issuer outage looks like an auth outage. For a short job, set the TTL above its runtime. For a long job, keep the TTL short, renew before expiry and retry when the issuer is down.

### Readiness checklist
<!--meta polarity=check-->

- Default to deny: grant each identity explicit permissions mapped to a stated need, not an inherited broad role.
- Prefer short-lived, scoped credentials over long-lived broad keys wherever the workflow allows.
- Recertify standing grants on a schedule and prune permissions the usage data shows are dormant.
- Provide an audited, time-boxed break-glass path so least privilege never locks out incident response.
- Rotate long-lived secrets that cannot be made short-lived, and track their age.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Auth & Access](../../themes/auth-and-access.md) — Grant the minimum needed, no more {#fluency-auth-and-access}
- [Securing Availability](../../themes/securing-availability.md) — Bound how far any single compromise reaches {#fluency-securing-availability}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Gatekeeper](../distributed/routing/gatekeeper.md) — A gatekeeper is least privilege applied to the exposed surface
- [Authorization Enforcer (RBAC)](./authorization-enforcer.md) — Grant only what the role needs
- [Valet Key](../distributed/routing/valet-key.md) — Scoped, expiring access is least privilege
- [Identity Is the Perimeter](../../principles/identity-as-perimeter.md) — Privilege scoped per identity is what makes identity the real boundary
- [Identity & Access](../../capabilities/identity.md) — The cloud gives you the scoping tools; granting narrowly remains a choice.
- [Resource Organisation](../../capabilities/resources.md) — Scope starts with the resource hierarchy, before any role is written.
- [Quarantine](./quarantine.md) — Narrow access to the quarantine store stops production from pulling an unchecked artifact
- [Defense in Depth](../../principles/defense-in-depth.md) — Each component's narrow access is a layer that bounds a breach.
- [Secure Session Manager](./secure-session-manager.md) — Expiring sessions give the short-lived grant

**Generalizes**

- [Agent Sandboxing](./agent-sandboxing.md) — The general rule this narrows: an agent gets the paths and hosts its task needs, and no more

**Demonstrated by**

- [LeetCode](../../designs/leetcode.md) — untrusted submitted code is granted only the minimum it needs to be graded and nothing more
- [Dropbox](../../designs/dropbox.md) — short-lived, single-object signed URLs are least privilege applied to a bearer token, limiting the blast radius of a leaked link
- [Amazon Locker](../../designs/amazon-locker.md) — access is bounded to a single compartment and expires after seven days rather than being an open-ended credential
- [Instagram](../../designs/instagram.md) — A small case of granting a caller only its own identity rather than trusting an id it supplies

<!-- relationships:end -->
