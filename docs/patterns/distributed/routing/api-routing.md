---
title: API Routing
description: Decides what in a request names the service it wants
area: distributed-routing
owner: Oleksandr Derechei
tags: [routing, decoupling, edge]
status: stable
aliases: [path routing, hostname routing, header-based routing, path-based routing, request routing, URL routing, layer 7 routing, API gateway routing]
solves: [our services are spread over a dozen hostnames and every client hardcodes all of them, adding a service means another entry in the client SDK and another client release, one routing config change took down every service behind it at once, I want to send a slice of traffic to the new version without asking clients to change anything, the team that owns billing has to file a ticket with us to change its own URL]
asks: [How do I choose between subdomains and URL prefixes when exposing many teams' services as one API?, What is the scheme called where the address or a header decides which microservice answers a call?, "With many small programs behind one web address, how do I decide which one gets each call?", A broad /billing/* rule shadows /billing/export/* in our gateway and returns 404s; how should rule precedence be handled?]
---

# API Routing

Exposes many independently owned services to outside callers. It fixes what in a request names the service it wants — a path segment, a hostname, or an HTTP header. The choice decides who owns DNS, who reviews a routing change, and how much a client has to know before it can call anything.

## What it is
<!--meta block=description-->

Teams want to release alone, and callers want one thing to learn. API routing decides which part of a request, the path, the hostname or a header, names the service that answers it. Each scheme shifts the cost differently between the teams and the callers. The rules can run on your own proxy, a managed gateway or a CDN edge.

## Explained
<!--meta block=explain-->

Without a deliberate routing scheme, each team picks its own, and callers must learn them all. Use one when several teams' services must face outside callers as one API. Choose the scheme by who bears the cost of change. Hostnames, such as billing.api.example.com, give each team its own release schedule, but callers must track one name per service. Paths, such as /billing, put every service under one name. That is easier for callers but puts all routing in one shared configuration. Headers need a client you control, so keep them behind the front door, for versions and for trials on a slice of traffic. Then compare the cost of each place where the rules can run. Your own proxy costs most at low traffic and least at very high traffic, and a managed [gateway](api-gateway.md) is the reverse. A change to an edge function such as Lambda@Edge takes minutes to reach every location.

- **Shared configuration.** One bad rule in a shared path file becomes an outage for everyone, so have a second person review every change to it.
- **Rule pile-up.** Rules are added faster than removed, so delete old ones on a schedule.
- **Overlap surprises.** Routers resolve overlaps by list order or by most specific match, so learn which yours uses and test one sample request per rule.

**Example.** api.example.com holds 30 path rules from 6 teams on a router that takes the first match in list order. One team adds /billing/\* at position 4, and the export team's /billing/export/\* sits at position 21. About 2,000 export calls an hour then land on billing and return 404, because billing has no export route. You fix it by putting specific rules first. A test before each release, one sample request per rule asserting which upstream answers, would have caught it. A quarterly review also deletes the 8 rules that point to retired services. The cost is that review and test on a shared file, which hostname routing would have avoided.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one request reach the right service out of dozens behind the same address? The routing layer reads three things — host, path prefix, header — and on a first-match router the first rule whose own conditions all hold names the upstream, so rule order decides the result."
flowchart LR
    C["Client"]:::ext
    subgraph Front["One shared routing configuration"]
        R["Routing layer"]
        Rules[("Rule table")]
    end
    Svc["Orders service v2"]
    C -->|"1 GET api.example.com/orders/42, x-api-version: 2"| R
    R -->|"2 read the host, the path prefix, the header"| Rules
    Rules -->|"3 first matching rule names one upstream"| R
    R -->|"4 forward the request"| Svc
    Svc -->|"5 return the response"| R
    R -->|"6 answer the client"| C
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="Which of the three schemes is in play? Each reads a different part of the same request, and a real API usually runs two of them at once — one to reach the service, a header on top for the version."
flowchart LR
    C["Client"] -- "one HTTP request" --> R{"Routing layer<br/>reads the request"}
    R -- "host: billing.api.example.com" --> B["Billing service"]
    R -- "path: /orders/*" --> O["Orders service"]
    R -- "header: x-api-version: 2" --> V["Orders service v2"]
```

## Variations
<!--meta block=variations-->

- **Path routing** — Every service sits under one hostname, and a path segment selects it — `api.example.com/billing`. Consumers learn one address and one set of documentation, which is why most teams start here. The price is operational. Every team's traffic crosses one shared configuration and an extra hop of latency, and one misconfiguration can disrupt every service at once. Give it a change-management process you trust with that.
- **Hostname routing** — Each service gets its own name — `billing.api.example.com` — and teams own everything from the DNS entry down. Nothing is shared or coordinated at release time, and isolating a Region or version is one more label (`eu.billing.api.example.com`). Consumers must remember a hostname per API. A client SDK hides that, but you then carry versioning, multi-language support and breaking-change communication.
- **Header routing** — A header names the version, operation or variant, while the path still names the resource. Configuration changes are small and easy to automate, which suits version routing, feature flags and A/B tests. You need enough control of the client to set custom headers. Proxies, CDNs and load balancers also cap total header size, rarely a problem until headers and cookies accumulate.
- **Self-managed HTTP proxy** — An HTTP server or ingress controller maps requests to internal addresses by rule. Service teams get full control and pay no per-request platform fee. It is the cheapest option at very high volume and the most expensive below that. The cost moves from the invoice to the people who test and operate it. Work out the crossover first: it depends on request volume, the gateway's per-request price and those people's cost.
- **Managed [API gateway](./api-gateway.md)** — The same routing as a managed service, with authentication, [throttling](../resilience/rate-limiter.md), tracing and usage tiers at the same hop. Route on a wildcard, `/billing/*`, so adding an endpoint leaves the root configuration alone. Per-request pricing is the constraint at high volume.
- **[CDN](./cdn.md) edge routing** — Routing runs as code at the edge, which makes canary releases, A/B tests and path rewriting possible. It is cheap when you also want responses cached. One limit shapes it: a distribution caps its configured origins, 100 by default on CloudFront. A function that sets the origin per request can use one outside that list.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Clients bind** to a stable naming scheme while the services behind it are split, merged and moved.
- **One place for shared concerns** — path or header routing through a shared gateway applies auth, throttling, logging and tracing once, not in every service.
- **Nothing behind the routing layer** has to run on the same platform, language or cloud; being HTTP-compatible is the whole contract.
- **A rule can send** a slice of traffic somewhere new, which is what makes canaries and gradual cut-overs possible without touching clients.

### Cons
<!--meta polarity=con-->

- **Path and header routing** put every team's traffic through one shared configuration, where a bad change is a shared outage.
- **Hostname routing pushes the cost onto consumers**, who must learn and track a hostname per service.
- **Path and header routing add a hop**. Every request pays its latency, and no service behind the hop can be more available to callers than the hop. Hostname routing adds none unless a shared proxy sits behind the names.
- **Header routing needs client control** — so it cannot be the front door for a public API. It still carries versions and canary choices behind one.
- **Rules accumulate faster than anyone removes them**, and precedence between overlapping rules is where the surprises live.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several teams expose services** that outside callers should experience as one API.
- **The set of services behind** the boundary changes more often than the addresses clients are willing to update.
- **You need to shift traffic** — a new version, a canary, a Region — without a client release.
- **Downstream services** run on mixed platforms and only agree on HTTP.

### Avoid when
<!--meta polarity=avoid-->

- **There is one service and one client**, where a hostname and a deploy are the whole answer.
- **Callers are internal** and already discover each other through the platform's own service networking.
- **No team can own the shared routing configuration**, in which case hostname routing avoids the coordination the others require.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Wildcard prefixes on a managed gateway** — Map /billing/\* to the billing service instead of listing every billing path. The root configuration stays the same when billing adds an endpoint, so the billing team releases without touching the shared file. A managed gateway such as Amazon API Gateway picks the most specific route, so a narrower /billing/export/\* still wins. On a first-match router, list the narrower route above the wildcard.

- **Hostnames where no team can own a shared file** — Give each service its own name, such as billing.api.example.com. Each team then owns everything from the DNS entry down. Nothing is shared, so nothing needs coordinating at release time. Isolating a Region becomes one more label, eu.billing.api.example.com. Callers now track one name per service, so ship a client SDK and budget for its versioning.

- **A path front door with a header behind it** — Route public callers by path, so they learn one address. Have your own clients send a version header. Change the rule that maps the header to an upstream, and a slice of traffic shifts without a client release. Check that every proxy and CDN on the way forwards the header, or requests fall to the default route.

- **Specific rules first, and one test per rule** — On a first-match router, order overlapping rules from most to least specific. Before each release, send one sample request per rule and assert which upstream answers. The test catches a broad rule that swallows a narrower one before a caller sees a 404.

  ```typescript
  const cases = [
    { path: "/billing/export/123", upstream: "export" },
    { path: "/billing/invoices/7", upstream: "billing" },
  ];
  for (const c of cases) {
    const hit = router.match(c.path); // first match wins
    assert.equal(hit.upstream, c.upstream, c.path);
  }
  ```

### Bad
<!--meta polarity=bad-->

- **A broad rule above a narrow one** — A team adds /billing/\* at position 4 of 30 path rules. The export team's /billing/export/\* sits at position 21. The router takes the first match in list order, so about 2,000 export calls an hour reach billing and return 404. Alert when a rule's request rate falls to zero after a change; /billing/export/\* would have shown it.
- **Header routing as the public front door** — You ask outside callers to set a custom header that names the service. You do not control their clients, so requests without the header fall to the default route and answer 404. Proxies, CDNs and load balancers also cap total header size, which bites once headers and cookies accumulate. Keep the path or hostname as the front door and use headers behind it.
- **Every path of every service on the root gateway** — Each team lists each endpoint in the root configuration. Every new endpoint becomes an edit to the shared file, so every release queues behind a review of it. Each edit is also one more chance of a shared outage. Map a wildcard prefix per service instead.
- **An edge function as the rollback lever** — A bad routing change ships in an edge function, and you push a fix. A change to an edge function such as Lambda@Edge takes minutes to reach every location, so callers keep hitting the bad rule meanwhile. Keep rules you may need to revert fast on a proxy or gateway, or in an edge key-value store.

## Use cases
<!--meta block=usecases-->

- **Several teams, one public API** — Your outside callers should see one API while six teams ship services behind it. A routing scheme lets each team release alone while callers learn one naming scheme.
- **Splitting or moving a service** — You split, merge or move services more often than clients will update their addresses. Callers keep the same path or hostname, and only the rule behind it changes.
- **A canary or Region shift with no client release** — You need to send a slice of traffic to a new version or another Region. A routing rule moves that slice, so no client has to ship an update.
- **Services on mixed platforms** — Your services run on different languages, platforms or clouds, and agree only on HTTP. The routing layer asks nothing more than HTTP, so each team keeps its own stack.
- **One entry per client type** — You run a separate backend for web and for mobile. One hostname or path prefix per client type sends each client to its own backend.
- **Shared policy at one hop** — Every service needs auth, throttling, logging and tracing. Applying them at the routing hop means you write them once, not once per service.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — one rule table, all three schemes, first match wins"
type Rule = {
  host?: string;                    // hostname routing
  pathPrefix?: string;              // path routing
  header?: [name: string, value: string];   // header routing
  upstream: string;
};

// Order decides the result: the first match wins, so the most
// specific rule has to be listed first. Put the version override above the
// plain path rule or it can never be reached.
const rules: Rule[] = [
  { pathPrefix: "/orders", header: ["x-api-version", "2"], upstream: "http://orders-v2.internal" },
  { host: "billing.api.example.com",                       upstream: "http://billing.internal" },
  { pathPrefix: "/orders",                                 upstream: "http://orders.internal" },
];

// Whole segments only: /orders matches /orders and /orders/42, never /orders-export.
const under = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + "/");

function resolve(req: { headers: Record<string, string>; url: string }): string | undefined {
  const host = req.headers["host"];
  const path = new URL(req.url, `http://${host}`).pathname;

  for (const rule of rules) {
    if (rule.host && rule.host !== host) continue;
    if (rule.pathPrefix && !under(path, rule.pathPrefix)) continue;
    if (rule.header && req.headers[rule.header[0]] !== rule.header[1]) continue;
    return rule.upstream;   // every condition on this rule held
  }
  return undefined;         // no catch-all (a rule with only an upstream) is listed: answer 404, never guess
}

```

## In the wild
<!--meta block=wild-->

- **NGINX** — Open source since 2004; a regex `location` captures the service prefix, so one `proxy_pass` rule maps every /service/ path to its upstream. {#wild-nginx}
- **Envoy** — Open source, 2016; a virtual host tries routes in list order; the first match on path or header picks the cluster. {#wild-envoy}
- **Kubernetes Gateway API** — HTTPRoute reached v1.0 in 2023; one object matches host, path and headers to a Service. Its predecessor, Ingress, cannot match headers. {#wild-gateway-api}
- **Amazon API Gateway** — HTTP APIs since 2020; a greedy `{proxy+}` route sends a whole prefix to one service. The most specific route wins. {#wild-aws-api-gateway}
- **Amazon CloudFront** — CloudFront Functions pick the origin per request since November 2024; Lambda@Edge covers heavier logic. {#wild-cloudfront}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Rule precedence and specificity** — Some routers take the first match in list order: Envoy routes, Application Load Balancer (ALB) rule priorities, NGINX regex locations. Others take the most specific match: API Gateway, NGINX prefix locations, Gateway API. On a first-match router, a broad prefix above a narrow one makes the narrow rule unreachable, and the router reports no error.
- **Wildcard depth** — Whether the front routes on /billing/\* or on every path the billing service exposes. With wildcards, the shared configuration stays the same while teams add endpoints. Per-path mapping allows a policy per endpoint, but each new endpoint then needs a change here.
- **Default route behaviour** — What happens to a request no rule matched — a 404, or a catch-all origin. A catch-all hides routing mistakes as odd behaviour in whichever service inherited them.
- **Header size and forwarding allowance** — Which headers are forwarded to the origin and the total header budget the tier permits. Header-based routing lives inside that budget, alongside cookies and tracing headers.
- **Timeouts at the routing hop** — Connect and read timeouts to the upstream. Keep them inside the caller-facing deadline, or the hop turns a slow origin into a slow client with no error to show.

### Signals to watch
<!--meta polarity=signal-->

- **Per-rule request rate and error rate** — Traffic and 5xx broken down by matched rule. A rule whose rate falls to zero after a config change is the fastest way to see a routing regression.
- **Unmatched request count** — Requests that fell through to the default route or a 404. The count jumps when a rule is deleted or mistyped. A shadowed rule does not show here, because its requests still match a rule; watch the per-rule request rate for that.
- **Added latency at the routing hop** — Time spent in the routing layer versus at the origin. It turns the extra hop into a measured cost.
- **Configuration propagation age** — How long since the current rule set was fully deployed everywhere. It matters most for edge function code, which takes minutes to propagate.

### Failure modes under load
<!--meta polarity=failure-->

- **Shared-configuration blast radius** — With path or header routing, one bad rule sits in front of every service and takes them all down together. This is the risk hostname routing does not have, and the reason path routing needs a review process.
- **Rule shadowing** — On a first-match router, a newly added broad rule silently captures traffic meant for a narrower one listed below it. The router reports no error. Requests arrive at the wrong service, and callers get a 404 or a wrong response.
- **Propagation lag during an incident** — A change to edge function code such as Lambda@Edge takes minutes to reach every location. Its rollback takes as long. Routing data that a CloudFront function reads from CloudFront KeyValueStore reaches every location in seconds, so a bad rule kept there is quicker to revert.
- **Origin ceiling reached** — An edge routing tier such as CloudFront caps the origins one distribution can configure, 100 by default. The next origin you declare is refused until a quota increase lands. A CloudFront function can instead set an undeclared origin domain per request.
- **Header stripped in transit** — An intermediate proxy or CDN drops the custom header that the routing depends on. Requests land on the default route or the plain path rule with no obvious cause.

### Readiness checklist
<!--meta polarity=check-->

- The router's matching rule is known — first match or most specific — and rule order is reviewed where it decides
- An unmatched request answers 404 rather than falling into a catch-all origin
- Wildcard prefixes let teams add endpoints without editing the shared configuration
- Routing-hop timeouts sit inside the caller-facing deadline
- Per-rule traffic and unmatched counts are monitored, with an alert on a rule going to zero
- The rollback path for a routing change is rehearsed, and its propagation time is known
- Header-based routes are documented as internal — they assume a client you control

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [API Design](../../../themes/api-design.md) — What in a request names the service it wants {#fluency-api-design}
- [Global Traffic & Ingress](../../../themes/global-traffic-and-ingress.md) — Keep two application programming interface (API) versions live during a release {#fluency-global-traffic-and-ingress}
- [Continuous Validation](../../../themes/continuous-validation.md) — Route each caller to its version during the overlap {#fluency-continuous-validation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Feature Flag](./feature-flag.md) — A header rule can carry a flag choice behind the front door
- [API Gateway](./api-gateway.md) — The gateway is where a routing scheme is usually enforced, plus the policy applied on the way through
- [Reverse Proxy](./reverse-proxy.md) — A self-managed proxy is the cheapest place to run these rules at very high traffic, and the most work to operate
- [Load Balancer](./load-balancer.md) — Routing picks which service answers; the balancer picks which instance of it
- [Backend-for-Frontend](./bff.md) — One hostname or path prefix per client type is how a backend-for-frontend is exposed
- [API Versioning](./api-versioning.md) — Version selection is the most common reason to route on a header rather than on the path
- [Trie](../coordination/trie.md) — Routers can store path prefixes in a prefix tree to find the matching service
- [Canary Release](./canary-release.md) — A rule that sends a weighted slice of traffic to the new version is how a canary is executed
- [CDN](./cdn.md) — A CDN edge is one place routing rules can run. It adds caching, but a change to edge function code can take minutes to spread
- [Load balancers, proxies & gateways](../../../comparisons/load-balancers-and-gateways.md) — The edge products compared there carry out the routing decision

**Alternative to**

- [Service Discovery](./service-discovery.md) — Internal callers can resolve names without a routing front door
- [Service Mesh](./service-mesh.md) — Mesh proxies route internal calls; this fronts outside callers

**Enables**

- [Strangler Fig](../coordination/strangler-fig.md) — Rules move one slice of traffic at a time

**Implemented by**

- [Networking](../../../capabilities/networking.md) — Managed application programming interface (API) gateways express the route table declaratively — map wildcard prefixes rather than every path, or the gateway changes on every API change.

<!-- relationships:end -->
