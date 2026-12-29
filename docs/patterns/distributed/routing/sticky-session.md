---
title: Sticky Session
description: Pins each client to one backend for the life of its session
area: distributed-routing
owner: Oleksandr Derechei
tags: [routing, load-balancing, state-management]
status: stable
aliases: [session affinity, session persistence, sticky load balancing, cookie affinity]
solves: [users get randomly logged out when the load balancer routes them to a different server, the shopping cart looks empty on some requests but full on others behind the balancer, session state lives in one instance's memory and the next request hits a different instance, a websocket or long upload breaks when the request gets sent to another backend, I haven't moved sessions to a shared store yet but traffic bounces across instances]
asks: [How do I make the load balancer keep sending a visitor to the same server until they log out?, What is the load balancer setting called that uses a cookie to remember which machine a user was given?, How do I make sure a person always goes back to the same server that remembers them?, New autoscaled nodes stay idle because existing users keep their cookie-assigned target; what are the trade-offs of that routing?]
---

# Sticky Session

Pin each client to one backend by cookie or address, so its session state can stay in that instance's memory. The cost is uneven load and lost state on failure.

## What it is
<!--meta block=description-->

A sticky session, or session affinity, is a load-balancing policy. It routes every request from one client to the same backend instance for the length of its session. It exists for backends that keep per-client state in local memory, such as a login, cart or upload, which a plain balancer would scatter. The pin is a cookie naming the backend, or a hash of the client IP address.

## Explained
<!--meta block=explain-->

A sticky session ties each client to one backend instance. Every request in the session then goes to the instance that holds its state in memory. A [load balancer](load-balancer.md) assumes any instance can answer any request, which fails the moment a backend keeps something locally that a later request needs. A login, a cart or a half-finished upload are common cases. Choose it over moving that state into a shared store (see [stateless service](stateless-service.md)) when the state cannot leave the process yet. The hot path then needs no store read. Anything that must survive a crash still needs a store: save it there when it changes, so reads still come from memory.

- **Uneven load.** A few long-lived clients can weigh down some instances while the rest idle, so cap session length.
- **Slow rebalancing.** With a cookie pin, a new instance takes only new arrivals, and retiring one means waiting for its pins to expire.
- **Lost state.** A dead instance loses whatever lived only in its memory, so keep anything that matters in a store as well.
- **Address pinning.** Pinning by client address puts a whole office behind one NAT (shared address translator) on a single backend, so pin by cookie.

**Example.** Say four instances serve 400 users with a cookie pin, 100 each. Ten users run 30-minute uploads that all happen to pin to instance 2, whose CPU reaches 95% while the others sit at 30%. You add a fifth instance, but the 400 existing users stay where they are. The fifth instance takes only new arrivals, so the overload eases only as sessions end. If instance 1 crashes, its 100 users lose any cart held only in its memory, so you also save carts to a store.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does this client's session live, and how does the balancer find it again? Only in instance A's memory — so the cookie set at step 4 is what makes step 6 land back on the one instance that holds it."
flowchart LR
    C["Client"]
    LB["Load balancer"]
    subgraph Pinned["Instance A — the only copy of this session"]
        A["Instance A"]
        S[("Session in local memory")]
    end
    B["Instance B"]
    D["Instance C"]
    C -->|"1 first request, no cookie"| LB
    LB -->|"2 choose a backend"| A
    A -->|"3 keep the session in local memory"| S
    LB -->|"4 response with Set-Cookie naming A"| C
    C -->|"5 later request carries the cookie"| LB
    LB -->|"6 honour the pin, route back"| A
    LB -.->|"idle for this client"| B
    LB -.->|"idle for this client"| D
```

## Variations
<!--meta block=variations-->

- **Balancer-inserted cookie or application-cookie affinity** — The balancer adds its own affinity cookie naming the backend. Or it reuses a cookie the app already sets, such as a session id. For the app cookie it learns which backend each value maps to, or issues its own time-limited cookie keyed on it.
- **Source-IP or Layer-4 (transport-level) affinity** — Pin by hashing the client's address. It needs no cookie and works for any protocol. It collapses when many clients share one address. Cookie affinity needs a balancer that reads the HTTP request, so the balancer must terminate TLS (decrypt the traffic). Under TLS passthrough, only address or hash affinity is available.
- **[Consistent-hashing](./consistent-hashing.md) affinity** — Map the affinity key onto a hash ring. Adding or removing a backend then re-pins only a fraction of clients, instead of reshuffling every client when the pool changes size. No per-client table is kept. The re-pinned clients still lose any state held only in memory, a backend failure re-pins its keys silently, and hot keys cannot be rebalanced.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Lets each backend** keep session state in local memory, avoiding a shared session store and its network round-trip on every request.
- **Keeps a client's data warm on one instance**, so per-user caches and connections stay hot across requests.
- **Makes inherently pinned flows** work through a balancer: multi-request staged uploads, long-polling fallbacks, and a handshake of several requests before a stream.

### Cons
<!--meta polarity=con-->

- **Breaks even load spreading** — a handful of heavy or long-lived sessions can pin disproportionate load onto a few instances.
- **Instance failure loses pinned sessions** — every session pinned to a failed instance goes with it unless its state is persisted.
- **Slows elastic scaling**: with cookie affinity, a new instance receives only new sessions, so it relieves an overloaded peer slowly. Draining an instance means waiting for its sessions to end. Hash affinity moves existing clients at once: a small share with consistent hashing, most of them with a plain modulo hash. Moved clients lose state held only in memory.
- **Affinity fails for some clients** — IP affinity pins every client behind one NAT to one backend. Cookie affinity fails for clients that strip or reject cookies.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Backends hold per-session state** in local memory and you cannot externalize it yet.
- **A flow spans several requests** — a multi-step upload, a handshake before a stream, or a reconnect that must find its state. By default, the `socket.io` library starts with HTTP long-polling, and SignalR sends a negotiate request first, so both need the pin. Neither needs it when clients use WebSocket only and SignalR skips the negotiation. A plain WebSocket opens with one request on the connection it keeps, so its handshake needs no pin.
- **A warm per-user cache** on one instance makes repeat requests markedly cheaper when they return to it.

### Avoid when
<!--meta polarity=avoid-->

- **Instances are stateless** — affinity only skews load and buys nothing.
- **Even spread**, fast scale-out, and quick draining matter more to you than session locality.
- **Session state already lives** in a shared store or a self-contained token, such as Redis, a database or a signed JWT (JSON Web Token). The client can then land anywhere, so pinning only adds cost.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Keep a staged upload on one process** — A multi-request upload keeps its chunks in the memory of the instance that took the first one. Have the balancer insert a cookie naming that backend, so every later chunk lands on the same process. Without the pin, the balancer scatters chunks across instances and the upload never completes.
- **Pin a multi-request handshake before a stream** — By default, a SignalR client sends a negotiate request before it opens its websocket. Without a pin, the balancer can send the second request to a different instance, which does not know the connection. Pin the client by cookie, so the handshake and the stream land on the instance that holds that session.
- **Serve the cart from memory, save it to a store** — Read the cart from instance memory, so the hot path needs no store call. Write each change to a store when it happens. When an instance crashes, its users land elsewhere and reload their carts instead of losing them.
- **Re-pin a fraction when the pool changes size** — Hash the session key onto a ring rather than taking it modulo the instance count. Adding or removing a backend then re-pins only a fraction of clients. Those clients still lose memory-only state, so keep it in a store too.

### Bad
<!--meta polarity=bad-->

- **Pinning clients to stateless instances** — When every instance can answer every request, affinity buys nothing. It still skews load onto the instances holding the heaviest sessions, and it slows scale-out and draining. Turn affinity off until a backend holds state a later request needs.
- **Pinning by client address behind a shared NAT** — Address affinity hashes the client IP address. A whole office behind one NAT (shared address translator) or a corporate proxy shares that address, so all of it lands on a single backend. Pin by cookie instead, so each browser gets its own pin.
- **Keeping the only copy of a cart in memory** — Say four instances serve 400 users, 100 each, and carts live only in local memory. Instance 1 crashes and its 100 users lose their carts. The pin made the state local; it did not make it durable. Save anything that must survive a crash to a store.
- **Adding an instance to relieve a pinned hot spot** — Ten users run 30-minute uploads that all pin to instance 2. Its CPU reaches 95% while the others sit at 30%. With a cookie pin, a fifth instance takes only new arrivals, so instance 2 stays overloaded until those sessions end. Set the stickiness duration no longer than a session needs, and alert on per-instance load skew.

## Use cases
<!--meta block=usecases-->

- **State you cannot move out of the process yet** — Your backends keep a login, cart or upload in local memory. Moving that state to a shared store is still future work. Pin each client to the instance that holds its state, so the service runs behind a balancer today.
- **Websockets and server-sent events behind a balancer** — By default, a SignalR client opens its stream after a separate negotiate request. The instance that answered the negotiate request holds that session. Pin the client, so the handshake and the stream land on that same instance.
- **Long-polling fallbacks** — A client that cannot hold a stream polls in a chain of requests tied to one session. Pin it, so each poll returns to the instance that tracks what that client has already seen.
- **A warm per-user cache** — One instance builds a cache for a user that makes repeat requests cheaper. Affinity sends that user back to it, so the cache stays hot instead of being rebuilt on every instance the balancer picks.
- **Traffic the balancer cannot read as HTTP** — Under TLS passthrough or a non-HTTP protocol, the balancer cannot read a cookie. Pin by hashing the client address instead, as long as few clients share an address.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — cookie-based affinity: honour an existing pin, else pick fresh"
interface Instance { id: string; healthy: boolean }

const AFFINITY_COOKIE = "srv_id";
// Sliding: each response renews the cookie, so a pin ends after 30 minutes without a request.
// A client that stays active keeps its pin, so cap session length in the app as well.
const STICKINESS_SECONDS = 30 * 60;

class StickyBalancer {
  private cursor = 0;
  constructor(private readonly instances: Instance[]) {}

  // Honour an existing pin if its backend is still healthy; otherwise pick fresh.
  route(cookies: Record<string, string>): { instance: Instance; setCookie: string } {
    const pinned = this.instances.find((i) => i.id === cookies[AFFINITY_COOKIE] && i.healthy);
    const instance = pinned ?? this.pickHealthy();   // no pin, an expired one, or a host that is down
    const setCookie =
      `${AFFINITY_COOKIE}=${instance.id}; Max-Age=${STICKINESS_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Lax`;
    return { instance, setCookie };                  // set or renew the pin
  }

  private pickHealthy(): Instance {
    const healthy = this.instances.filter((i) => i.healthy);
    if (healthy.length === 0) throw new Error("no healthy instances");
    return healthy[this.cursor++ % healthy.length];  // round-robin for new clients
  }
}
```

## In the wild
<!--meta block=wild-->

- **HAProxy** — `cookie` with `insert`, current in 3.x; sets an affinity cookie on the first response, then routes later requests to that server. {#wild-haproxy}
- **NGINX** — `ip_hash` pins by client address; `sticky cookie`, NGINX Plus only until open-sourced in 1.29.6 (2026), pins by cookie and survives an address change. {#wild-nginx}
- **AWS Elastic Load Balancing** — Application Load Balancer target-group stickiness; an `AWSALB` duration cookie or an application cookie keeps a client on one target. {#wild-aws-elb}
- **Kubernetes Service** — `sessionAffinity: ClientIP` in the core v1 API; kube-proxy sends one client address to the same Pod, for 3 hours by default. {#wild-kubernetes-service}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Affinity mechanism** — Cookie-based versus source-IP hash. A cookie survives a client changing address and works behind NAT. An IP hash needs no cookie but pins a whole shared address onto one backend.
- **Stickiness duration / cookie lifetime** — How long a client stays pinned before the balancer can move it. Set it as a cookie Max-Age or a load-balancer stickiness duration. Size it from the session length seen in your logs: the idle timeout plus a margin. Note whether the clock is sliding (each request refreshes it) or absolute.
- **Affinity cookie attributes** — The cookie name plus its Secure, HttpOnly and SameSite flags, which limit script access and cross-site sending. A client can still set the value by hand. The balancer therefore accepts a pin only for a valid backend and treats it as a hint.
- **Failover when the pinned backend is down** — The balancer either re-pins the client to a healthy instance or fails the request. A re-pin drops any session held only in the dead instance.
- **Draining / stickiness on scale-in** — Whether a backend being removed keeps serving its pinned sessions until they end. Otherwise those sessions drop the instant the backend leaves rotation.

### Signals to watch
<!--meta polarity=signal-->

- **Per-instance load skew** — Requests or active sessions per backend. Affinity concentrates load, so alert when the busiest-to-median ratio stays above a threshold you set from a baseline week of normal traffic.
- **Session-loss / re-pin rate** — How often instance churn or expiry forces clients onto a new backend. Each re-pin drops an in-memory session unless its state is persisted.
- **Sessions pinned per draining instance** — How many live sessions a scale-in or deploying instance still holds. That number decides how long the instance must keep running before you can remove it.

### Failure modes under load
<!--meta polarity=failure-->

- **Instance loss drops its sessions** — Watch the re-pin rate: a crashed or recycled instance takes its pinned clients' in-memory state with it.
- **Hot-instance skew** — A few heavy or long-lived sessions pin onto a few backends and saturate them. With cookie affinity, a freshly added instance sits nearly idle.
- **NAT collapse under IP affinity** — Many clients behind one NAT, proxy, or carrier-grade NAT all hash to the same backend. That backend is overloaded while the rest of the pool is underused.
- **Scale-out gives no relief** — With cookie affinity, a new instance takes only new clients, so watch per-instance skew after adding capacity.

### Readiness checklist
<!--meta polarity=check-->

- Decide the failure policy up front: on losing a pinned instance, re-pin and accept session loss, or persist the session so a re-pin is transparent.
- Set the stickiness duration no longer than the session actually needs, so the pool can rebalance.
- Prefer cookie affinity over source-IP affinity wherever clients sit behind NAT or shared proxies.
- Set Secure, HttpOnly and SameSite on the affinity cookie to limit exposure, and never treat the cookie as authorisation.
- Keep shared caches from storing the response that sets the affinity cookie (HAProxy `cookie ... insert indirect nocache`), or one client's pin reaches others.
- Confirm connection draining holds the pinned sessions on a scale-in instance until they end or migrate, rather than cutting them.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Real-Time Updates](../../../themes/realtime-updates.md) — Return a long-polling client to the server that holds its session {#fluency-realtime-updates}
- [Global Traffic & Ingress](../../../themes/global-traffic-and-ingress.md) — Stop a user flipping between versions mid-session {#fluency-global-traffic-and-ingress}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Long Polling](../../messaging/long-polling.md) — A poll chain whose state sits in one node needs each poll back on that node
- [WebSocket](../../messaging/websocket.md) — A reconnect, or a handshake of several requests, must reach the instance that holds the client's session.
- [API Gateway](./api-gateway.md) — A gateway in front of stateful instances must send each client's requests to the one that holds its session.
- [Consistent Hashing](./consistent-hashing.md) — Hashing the client or session key to a backend is the stateless-balancer way to get affinity; the ring keeps most pins when instances change.

**Alternative to**

- [Stateless Service](./stateless-service.md) — When a service cannot be made stateless, pin each client to the node that holds its state.
- [Design to Scale Out](../../../principles/scale-out.md) — Affinity trades free instance replacement for session locality
- [Secure Session Manager](../../security/secure-session-manager.md) — Pinning skips the shared store but loses the session when its node fails

**Variant of**

- [Load Balancer](./load-balancer.md) — Sticky sessions are a load-balancing policy that pins a client to one backend, trading even spread for session locality.

**Exposed to**

- [Host Header Rewriting](../../../hazards/host-header-rewriting.md) — Cookie affinity breaks when a proxy rewrites the host in front of the layer that issues the cookie for that host

**Demonstrated by**

- [Google Docs](../../../designs/google-docs.md) — all connections belonging to one session deterministically land on the same backend instance so shared state stays local
- [Robinhood](../../../designs/robinhood.md) — stateful streaming connections require session affinity so a watch-list change reaches the stream's server

**Implemented by**

- [Networking](../../../capabilities/networking.md) — Balancer affinity pins a caller to one backend without your code holding the mapping.

<!-- relationships:end -->
