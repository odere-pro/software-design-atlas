---
title: Authorization Enforcer (RBAC)
description: Centralizes checking what a role is allowed to do
area: security
owner: Oleksandr Derechei
tags: [security, access-control]
status: stable
aliases: [RBAC, authz, PEP, authorization, access control, role-based access control, policy enforcement point, permission check]
solves: [a user changed the id in the URL and pulled up another customer record, checking whether someone is an admin is copy-pasted in forty places and each copy is slightly different, compliance asked me who can delete records and I had to grep the whole codebase to answer, giving a new team read-only access requires a code change and a deploy, a regular user reached an endpoint that was only ever meant for staff]
asks: [How do I decide in one central place whether a signed-in person may edit or delete a given record?, What is the single checkpoint called that answers whether this person can do this action on this thing?, How do I make sure only bosses can delete things in my app while others can just look?, "How do we replace scattered isAdmin conditionals with one decision point that takes subject, action and resource and returns 403?"]
---

# Authorization Enforcer (RBAC)

Centralizes every check of what a role is allowed to do into one enforcement point. An action is then granted or refused the same way everywhere it is requested.

## What it is
<!--meta block=description-->

An authorization enforcer is the single choke point every access decision passes through. Given a subject, an action and a resource, it answers whether the action is allowed. It replaces permission checks copy-pasted into controllers, services and jobs, where one missed check is a privilege-escalation bug. It sits at a fixed point in the request path. The role-to-permission mapping lives elsewhere, so swapping that source never touches a call site.

## Explained
<!--meta block=explain-->

An authorization enforcer is one place that answers one question: can this person do this action on this thing? The rest of the system accepts its answer. Choose it over checks written inside each handler when permissions change often or must be audited. You then change a role once and it takes effect everywhere, and you read one policy to see who can do what.

- **Role explosion.** A role per edge case becomes per-user exceptions; keep roles few and coarse.
- **Over-granting.** Coarse roles grant too much; pass the resource to the enforcer for rules like owner-only edit.
- **Hot path.** Every request waits on it and it is one point of failure; keep decisions fast and choose per route what failure does.
- **Context rules.** Rules about time or location need extra inputs; pass them in deliberately.

**Example.** A document service has viewer, editor and admin roles, and the delete request for document 42 needs admin. Removing the delete button protects nothing: a viewer can send the request by hand. The enforcer finds no delete permission and answers 403 before the handler runs. Without it, say one of 30 handlers forgot its check and would delete the document. The cost shows with the rule editors edit only the documents they own. That is not a role; one role per editor would mean, say, 200 roles for 200 editors. Instead the enforcer receives the document owner with each call and compares it to the caller.

## How it works
<!--meta block=structure-->

```mermaid caption="What stops a handler from deciding for itself who may delete a document? The authorization enforcer decides on subject, action and resource in one place, so a permission change lands everywhere at once and step 5 hands the handler an action already known to be allowed."
flowchart LR
    Cl["Caller"]:::ext
    AE["Authentication enforcer"]:::ext
    subgraph PDP["One place decides allow or deny"]
        Enf["Authorization enforcer"]
        Policy[("Roles and permissions")]
    end
    H["Request handler"]
    Cl -->|"1 request: this action, this resource"| AE
    AE -->|"2 hand on the verified identity"| Enf
    Enf -->|"3 which roles, and what may they do?"| Policy
    Enf -->|"4 not permitted: 403, stops here"| Cl
    Enf -->|"5 permitted: run the action"| H
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Attribute-Based Access Control (ABAC)** — Decisions weigh attributes of subject, resource and environment, such as department or time of day, instead of a fixed role. Rules are harder to audit at a glance.
- **Access Control Lists (ACL)** — Permissions attach directly to each resource as a list of subjects allowed to act on it. This is fine-grained, but unwieldy once resources number in the thousands.
- **Policy-based / externalized authorization** — A policy engine, such as Open Policy Agent or Cedar, evaluates rules against each request. Policy is then versioned and tested independently of application code.
- **Relationship-Based Access Control (ReBAC)** — Access follows a graph of relationships such as "member of", "owns" and "shared with". Google Zanzibar (paper 2019) is the model, and engines such as OpenFGA and SpiceDB run it today.
- **Role hierarchy** — Roles inherit permissions from parent roles, so "Admin" gets everything "Editor" gets plus more, without every grant being repeated per role.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Centralizes every access decision** in one auditable place instead of scattered checks, provided every path routes through it.
- **Changing a role's permissions takes effect everywhere** once caches and policy copies refresh, with no code redeploy. The longest wait is the refresh interval plus the cache time to live.
- **Makes "who can do what" answerable** by reading one policy, not grepping the codebase.
- **Swaps the policy source** (file, database, policy engine) without touching a call site.

### Cons
<!--meta polarity=con-->

- **Role explosion** — with a role for every edge case, you are again granting exceptions user by user.
- **Coarse roles either over-grant** permissions or force awkward role-splitting to stay precise.
- **The enforcer is a single point** of failure and a hot path that has to stay fast.
- **Does not capture context-dependent rules** — ownership, time, location — without extra machinery.
- **Coverage depends on every path** calling the enforcer; one unrouted path is unguarded.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Multiple roles need different**, well-defined sets of permissions across the system.
- **You need one auditable place** to answer "who can do what" for a security or compliance review.
- **Permissions change often enough** that hard-coding a check per call site is unsustainable.

### Avoid when
<!--meta polarity=avoid-->

- **Rules depend more on resource attributes or relationships** than on roles. Choose ABAC or ReBAC as the model, and run it behind the same enforcer.
- **There is effectively one role** — every authenticated user can do everything — so the check is a no-op.
- **Permissions differ per individual**, not per role. A role invented per user is not RBAC, so choose ACLs or ReBAC as the model behind the enforcer.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Deny on the server before the delete runs** — A document service has viewer, editor and admin roles. The delete request for document 42 needs admin. Hiding the delete button protects nothing, because a viewer can send the request by hand. The route asks the enforcer before the handler runs. The enforcer finds no delete permission, so the caller gets 403 and the document is never removed.

  ```typescript
  const requires = (action) => (req, res, next) =>
    enforcer.can(req.user.id, action) ? next() : res.status(403).end();

  app.delete("/documents/:id", requires("delete"), async (req, res) => {
    const doc = await docs.get(req.params.id);
    if (!doc) return res.status(404).end();
    await docs.remove(doc.id);
    res.status(204).end();
  });
  ```

- **Pass the resource for owner-only rules** — Editors may edit only the documents they own. A role per editor would mean 200 roles for 200 editors. This check needs the document, so the handler loads it first and asks the enforcer before changing it. The enforcer compares the document owner to the caller. Roles stay few. When most rules look like this, switch the model to ABAC or ReBAC and keep the same enforcer.

- **Answer the audit from one policy** — A compliance review asks who can delete documents. When every path calls the enforcer, read the answer from the one policy instead of grepping 30 handlers. When the answer is wrong, change the role once. It takes effect on every path after caches and policy copies refresh, with no code redeploy.

- **Check again behind the gateway** — A [gatekeeper](../distributed/routing/gatekeeper.md) screens requests at the perimeter, but an internal call can reach a service without crossing it. Have each service ask the enforcer too, as [defense in depth](../../principles/defense-in-depth.md) asks, so a bypassed perimeter does not leave the service open. Run the [authentication enforcer](authentication-enforcer.md) first, because a role check means nothing before you know who is asking.

### Bad
<!--meta polarity=bad-->

- **An enforcer that one path skips** — The web routes call the enforcer. A nightly job and one new route call the data layer directly. The policy reads correct, and the audit passes. The unrouted path is still unguarded, so an ordinary user can reach an administrator's task through it. Coverage depends on every path calling the enforcer, so test for the path that does not.
- **A role for every edge case** — Each request for an exception becomes a new role. In the end the system holds one role per team, then one per user. You are again granting exceptions user by user. Nobody can read the policy to answer who can do what. Keep roles coarse and pass the resource for rules like owner-only edit.
- **An enforcer where every user can do everything** — An internal tool has one role: every signed-in user can do every action. The enforcer answers yes to every call. It still sits on the hot path and still fails as one point. You pay its latency and its outage risk for a check that is a no-op.
- **No decision for when the enforcer is down** — Every request waits on the enforcer, and nobody chose what happens when it cannot answer. If it fails closed everywhere, one outage stops every route. If it fails open everywhere, the outage grants every action. Choose the failure behaviour per route, and keep each decision fast.

## Use cases
<!--meta block=usecases-->

- **Several roles across many screens** — An admin console has viewer, editor and admin roles, each with a defined set of actions. One enforcer keeps each role's permissions the same on every screen and API route.
- **A security or compliance review** — An auditor needs to know who can do what. If every path calls the enforcer, reading one policy answers that question, with no grep through handlers.
- **Permissions that change often** — New grants arrive every few weeks. Changing a role in one policy beats editing a check at each call site. It needs no code redeploy and takes effect once caches and policy copies refresh.
- **Services behind a shared gateway** — Each service decides what an admitted caller may do on its own data. The [API gateway](../distributed/routing/api-gateway.md) guards the edge, and the enforcer guards each service behind it.
- **Team access to a Kubernetes cluster** — Role and RoleBinding objects grant a team its actions. The API server checks each request against the bindings. RBAC has no deny rules, so it refuses any action no binding grants.
- **Background jobs that act for a user** — A job acting on a user's behalf calls the same enforcer as the web request. The job is then refused whatever the user is refused. A job that calls the data layer directly skips the check.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal RBAC enforcer"
type Role = "viewer" | "editor" | "admin";

const permissions: Record<Role, Set<string>> = {
  viewer: new Set(["read"]),
  editor: new Set(["read", "write"]),
  admin: new Set(["read", "write", "delete"]),
};

class AuthorizationEnforcer {
  constructor(private readonly rolesOf: (userId: string) => Role[]) {}

  can(userId: string, action: string, resource?: { ownerId: string }): boolean {
    const roles = this.rolesOf(userId);
    // Owner-only edit: a non-owner needs the admin role. No resource passed counts as non-owner.
    if (action === "write" && resource?.ownerId !== userId && !roles.includes("admin")) {
      return false;
    }
    // An unknown role has no entry, so it denies.
    return roles.some((role) => permissions[role]?.has(action) ?? false);
  }

  enforce(userId: string, action: string, resource?: { ownerId: string }): void {
    if (!this.can(userId, action, resource)) {
      throw new Error(`forbidden: ${action}`); // nothing past this line runs
    }
  }
}

// Every mutating call passes through the same gate.
const authz = new AuthorizationEnforcer(getUserRoles);
authz.enforce(currentUser.id, "delete");
await documents.delete(docId);

// Owner-only edit: pass the resource so the rule can compare owners.
authz.enforce(currentUser.id, "write", { ownerId: doc.ownerId });
```

## In the wild
<!--meta block=wild-->

- **Open Policy Agent** — services ask it allow or deny; it evaluates Rego policy and can log its decisions for audit. {#wild-open-policy-agent}
- **Kubernetes RBAC** — Stable since 1.8 (2017); the API server checks each request against RoleBindings and refuses whatever no binding grants. {#wild-kubernetes-rbac}
- **AWS identity and access management (IAM)** — denies every non-root request by default; one explicit Deny in any policy that applies overrides every Allow. {#wild-aws-iam}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Default effect (deny-by-default)** — What happens to a request that matches no rule. Deny-by-default refuses it. Allow-by-default turns every policy gap into access.
- **Decision cache time to live (TTL)** — How long an allow/deny decision is memoized before re-evaluation. Longer cuts evaluation cost on hot paths but means a revoked permission can still be honored until the entry expires. Set it together with the refresh interval, so that their sum stays within the longest revocation delay you accept.
- **Policy / role-data refresh interval** — How often the enforcer pulls updated roles and policy from its source, such as a database. A permission change can take this interval plus the decision cache TTL to reach every request, unless a refresh clears the cache.
- **Deployment topology** — A colocated sidecar or embedded library keeps decision latency and availability under local control. A central remote service is easier to govern but adds a network hop and a shared dependency to every request.

### Signals to watch
<!--meta polarity=signal-->

- **403 / denial rate** — A jump after a policy change usually means over-restriction: a needed grant was dropped. An unexpected drop toward zero can mean over-grant or a check being skipped. Alert on deviation from a per-route baseline, and compare with the policy deploy time.
- **Authorization enforcer decision latency (p99)** — Time the enforcer takes to answer one allow or deny on the request path. A rising p99 means every request slows, so look at the policy size and the remote hop.
- **Policy / role-data staleness** — Age of the policy and role mapping the enforcer is actually using versus the source of truth. Rising staleness means revocations and new grants are not yet in effect.
- **Decision cache hit ratio** — Fraction of decisions served from cache versus fully re-evaluated. A falling ratio predicts rising evaluation cost and latency on the hot path.

### Failure modes under load
<!--meta polarity=failure-->

- **Policy engine unreachable** — The central decision point goes down. Every route that fails closed then refuses legitimate users too, which is an availability outage. Mitigate: run the decision point embedded or as a sidecar, fail closed for writes, and limit any fail-open to named read routes.
- **Stale policy after a revocation** — A role loses a permission, but the enforcer keeps an old cached decision or an old policy copy. The revoked action keeps succeeding until both have refreshed.
- **Over-broad role (privilege creep)** — Coarse roles, or roles that gained permissions over time, grant more than any holder needs. A compromised or mistaken account can then do far more than intended. Nobody notices until an audit or incident.
- **Slow evaluation on the hot path** — Complex rules or a slow remote decision service add latency to every request. Under load the enforcer becomes the bottleneck.
- **Silent grants while failing open** — The engine is unreachable and a route's fail mode is open. Every signed-in caller can then use that route until the engine returns. Mitigate: fail closed except on named read routes, and alert on every request allowed this way.

### Readiness checklist
<!--meta polarity=check-->

- Confirm the default effect is deny: a request matching no rule is refused, not allowed.
- Verify every path routes through the enforcer. Add a test that lists all routes and jobs. It fails on one without an enforcer call, unless that path is marked public. Then grep for inline permission checks that decide on their own.
- Test that revoking a permission takes effect within the refresh interval plus the cache time to live, not just eventually.
- Load-test decision latency on the hot path with the decision cache cold.
- Decide and document the fail mode when the policy source is unreachable — fail closed unless a route has a stated reason not to.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Auth & Access](../../themes/auth-and-access.md) — Decide what the role may do {#fluency-auth-and-access}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Least Privilege](./least-privilege.md) — Grant only what the role needs
- [Secure Session Manager](./secure-session-manager.md) — Reads the identity and roles the session carries forward
- [Identity Is the Perimeter](../../principles/identity-as-perimeter.md) — Authorization is the half of the boundary that identity alone cannot cover
- [Intercepting Validator](./intercepting-validator.md) — Validation rejects malformed input at the edge; this decides what the valid caller may do, per service.
- [Gatekeeper](../distributed/routing/gatekeeper.md) — The gatekeeper screens requests at the perimeter; this enforces the role's permissions at each service behind it.
- [Single Access Point](./single-access-point.md) — The single entry point guards the perimeter; this decides what an admitted caller may do.
- [Defense in Depth](../../principles/defense-in-depth.md) — Defense in depth asks for this check behind the gateway too
- [Federated Identity](../distributed/coordination/federated-identity.md) — Takes the identity a federation provider has verified and checks its permissions
- [API Gateway](../distributed/routing/api-gateway.md) — The gateway screens the edge; each service behind it still asks the enforcer
- [Secure Logger](./secure-logger.md) — Its allow and deny decisions become audit events

**Requires**

- [Authentication Enforcer](./authentication-enforcer.md) — Needs a verified identity to check, since a role check means nothing before you know who is asking; identity and permission are distinct steps

**Implemented by**

- [Identity & Access](../../capabilities/identity.md) — The cloud's identity and access management (IAM) engine is this, applied to every resource.
- [Resource Organisation](../../capabilities/resources.md) — Guardrails above the account: service control policies cap what its identities can do. Azure Policy and Organization Policy mainly limit how resources are configured.

<!-- relationships:end -->
