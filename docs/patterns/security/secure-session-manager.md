---
title: Secure Session Manager
description: "Issues, tracks, and expires session state safely"
area: security
owner: Oleksandr Derechei
tags: [security, authentication, state-management, lifecycle]
status: stable
aliases: [session management, session cookie handling, login session, web session management]
solves: [logging out does not actually stop the old cookie from working, someone grabbed a cookie off a shared machine and it still gets them in months later, a compromised account stays logged in and I have no way to kick it out before the token expires, users get signed out at random whenever their request lands on a different server, I keep asking people to log in again on every single page because nothing remembers them]
asks: [How do I remember who is signed in between requests and still be able to cancel their access on demand?, "What is the server component that hands out random login identifiers, times them out and revokes them?", How does a website know it is still me when I click to another page after signing in?, "How do I prevent fixation by regenerating the cookie identifier at login, with both idle and absolute timeouts?"]
favourite: true
---

# Secure Session Manager

Issues an opaque session token at login and keeps its real state under server control. It forces the token to expire, rotate, or die on logout, so identity never rides on a permanent key to the account.

## What it is
<!--meta block=description-->

HTTP has no memory, so something must carry the sign-in decision to the next request. A secure session manager is the one component that issues the session identifier, decides how long it stays good and can cancel it on demand. It keeps the state server-side behind an opaque handle, or in a signed token the client can read, so that token carries no secrets. Either way the identifier is a secret. It sits downstream of authentication.

## Explained
<!--meta block=explain-->

A secure session manager gives a signed-in user a cookie that travels with each request. The cookie holds an unguessable random identifier that points to state on the server. In the other design it holds a signed token that contains the state itself. The state says who they are, what they may do and when the session expires. Without a session manager, you ask for the password on every page, or you trust a value the user can edit. Treat the identifier as a secret, random from a strong source. Send it only over encrypted connections, hide it from page scripts, and replace it at login so a planted one is useless. Choose a server-side store over a signed token when you must end sessions on demand. A signed token cannot be revoked before it expires without a denylist (a list of cancelled ids).

- **Store availability.** The store is as critical as login, since its outage logs everyone out; give it that availability.
- **Sliding expiry.** Each request renews the idle timeout, so it keeps a stolen session alive; add an absolute maximum age.
- **Signing key.** A leaked key exposes every session; rehearse key rotation.
- **URL leaks.** An identifier in a URL leaks through logs and shared links; keep it in a cookie.

**Example.** An attacker emails a victim the link bank.example/?sid=abc123, hoping the site keeps that identifier through login. Without regeneration the victim signs in, the server attaches the account to abc123, and the attacker, who already knows abc123, is signed in too. With regeneration, login issues a new 32-byte random id, 256 bits, and abc123 is dead. A stolen cookie is limited too: idle expiry is 30 minutes and the absolute cap is 8 hours. An attacker who keeps the session active still loses it at 8 hours. The cost is a store lookup on every request.

## How it works
<!--meta block=structure-->

```mermaid caption="How does the request after login know who you are? Step 4 hands back an opaque id and step 6 checks it in one component, so expiry and logout are one decision instead of a rule repeated on every route."
flowchart LR
    Br["Browser"]:::ext
    Auth["Authentication enforcer"]
    App["Application"]
    subgraph Mgr["One place issues, validates and revokes"]
        SM["Session manager"]
        Store[("Session store")]
    end
    Br -->|"1 sign in with credentials"| Auth
    Auth -->|"2 identity confirmed"| SM
    SM -->|"3 record subject, scopes, expiry"| Store
    SM -->|"4 fresh random id, HttpOnly cookie"| Br
    Br -->|"5 send the id with every later request"| App
    App -->|"6 validate and renew, or reject"| SM
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What ends a session, and which limit can renewal not extend? Activity renews only the idle timeout; the absolute cap and revocation end the session whatever the activity."
stateDiagram-v2
    [*] --> Anonymous
    Anonymous --> Active: login, session issued
    Active --> Active: request, sliding renewal
    Active --> Expired: idle timeout or max age reached
    Active --> Revoked: logout or misuse detected
    Expired --> [*]
    Revoked --> [*]
    note right of Active: server validates the token on every request
    note right of Revoked: store entry deleted or token added to the denylist
```

## Variations
<!--meta block=variations-->

- **Opaque token, server-side store** — The session ID is a random, unguessable string. All real state (user, roles, expiry) lives server-side in Redis, Valkey or a database, so the ID discloses no user data. Whoever holds the ID can still use the session until it ends.
- **Stateless signed session with a JSON Web Token (JWT)** — Claims are encoded and signed into the token, so validation needs no store lookup. The cost: you cannot revoke a single token before it expires without a separate denylist.
- **Sliding versus fixed expiration** — Sliding renews the timeout on every request, keeping active users signed in indefinitely. A fixed absolute expiry caps how long a hijacked session stays usable regardless of activity.
- **Session ID rotation on privilege change** — Issue a fresh ID at login and again at any escalation, and invalidate the old one immediately. This is the standard defense against session fixation.
- **Refresh token / access token pair** — A short-lived access token authorizes each call. A longer-lived refresh token, stored more carefully, is exchanged for new ones, which narrows the damage from a leaked access token. Rotate the refresh token on each use, treat a replayed one as theft, and record each one server-side so it can be revoked.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Confines identity state** to one component instead of scattering ad hoc cookies across the app.
- **Expiration and revocation are enforced in one place**, narrowing the window a stolen token stays useful to the idle and absolute limits, or to revocation.
- **Regenerating the id** at login and on privilege change defeats session fixation, provided no route accepts an id from the URL.
- **Server-side sessions are revoked** on the next request, provided every node reads the same authoritative store with no local cache. A compromised account can then be locked out mid-session.

### Cons
<!--meta polarity=con-->

- **A server-side session store** adds a stateful dependency with its own scaling and availability needs. Its outage reads to users as a total logout, so give it the availability of the login path, not of a cache.
- **Stateless signed tokens cannot** be revoked before expiry without an extra denylist, undermining "stateless."
- **Sliding expiration keeps hijacked sessions alive** — a hijacked-but-active session lives indefinitely unless capped by an absolute max age.
- **Session data is a high-value target.** A leaked store or signing key compromises every active session at once, so rehearse key rotation before you need it.
- **A signed-in user's session ID must never travel in a URL.** An ID in a query string leaks through server logs, browser history, bookmarks, the Referer header and shared links. It also gives an attacker a fixation vector. The one exception is an expiring, single-use link whose token the server stores only as a hash.
- **Cookie transport makes the session ambient**, so state-changing routes need cross-site request forgery (CSRF) defence: SameSite plus a token.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Identity across stateless requests** — any authenticated user needs their identity carried across multiple stateless HTTP requests.
- **You need central control to revoke sessions**, force logout, or cap how long a session can live.
- **Several app instances must recognize the same session** through a shared, server-side store.

### Avoid when
<!--meta polarity=avoid-->

- **Every call is independently self-verifying** — a signed request per call with no login step at all.
- **A single short-lived**, unrevokable token is genuinely acceptable and pre-expiry revocation does not matter.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Regenerate the id at login** — An attacker emails a victim a link carrying sid=abc123. Your login issues a new 32-byte random id and kills abc123, so the attacker holds a dead handle. Regenerate on privilege change too, and refuse ids from URLs so no route keeps a planted one.
- **Pair idle expiry with an absolute cap** — Set idle expiry to 30 minutes and an absolute cap to 8 hours. An attacker who steals the cookie and keeps it active still loses it at 8 hours. Sliding renewal keeps real users signed in, and the cap limits how long a stolen cookie stays useful.
- **Revoke through one shared store** — Every app instance reads the same server-side store with no local cache. When an account is compromised, you delete its session and the next request fails on every node. The cost is a store lookup per request, which buys lockout mid-session.
- **Keep the id in a hardened cookie** — Send the identifier only in a cookie, never in a URL. Mark the cookie secure and hide it from page scripts. Add SameSite plus a token on state-changing routes, because a cookie rides along on every request and invites cross-site request forgery.

### Bad
<!--meta polarity=bad-->

- **Session id in the query string** — A route accepts ?sid= in the URL. The id leaks through server logs, browser history, bookmarks, the Referer header and any shared link. It also hands an attacker a fixation vector, so regenerating at login no longer protects every route.
- **Sliding expiry with no maximum age** — Each request renews the timeout and nothing caps the total. A hijacked session that the attacker keeps active never expires. You lose the one limit that ends a theft without anyone noticing it.
- **Signed tokens where you must force logout** — You pick a self-contained signed token to skip the store. Later you need to cut off a compromised account. The token stays valid until it expires. Adding a denylist brings the store back, so you pay for both designs.
- **Session store run like a cache** — The team gives the session store the availability budget of a cache. When it goes down, every user experiences it as a total logout. Give the store the availability of the login path, because it is just as critical.

## Use cases
<!--meta block=usecases-->

- **Many instances, one signed-in user** — Your app runs several instances behind a load balancer. Every instance reads the same server-side store, so any of them recognizes the session and a [stateless service](../distributed/routing/stateless-service.md) needs no sticky routing. The cost is a store lookup on each request.
- **Locking out a compromised account** — A security team must end a session mid-use, force a logout or cap session length. A server-side store that every node reads, with no local cache, makes revocation take effect on the next request.
- **Carrying a federated sign-in** — An [external identity provider](../distributed/coordination/federated-identity.md) authenticates the user once. The session carries that identity across later requests, so the user does not go back to the provider on every page.
- **Feeding per-request access checks** — Each request needs the subject and roles before an [authorization check](authorization-enforcer.md) can run. The session holds them server-side, so the client sends only an unguessable identifier and never roles it could edit.
- **A session for someone with no account** — A know-your-customer flow, as in [persona identification](../../designs/persona-identification.md), sends an opaque single-use link backed by a stored hash. Otherwise keep the session id in a cookie, never in a link, because an id in a URL leaks through logs, history and shared links.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — issue, validate, destroy"
import { randomBytes } from "node:crypto";

// Stands in for one shared store, such as Redis, that every app instance reads.
// A real store should key it by a hash of the id, as the second sketch does.
const sessions = new Map<string, { userId: string; expiresAt: number; absoluteExpiresAt: number }>();

// The id is a secret: unguessable random bytes, and nothing about the user in it.
function login(req: Request, res: Response, userId: string) {
  sessions.delete(req.cookies.sid); // drop any prior id, so a planted one dies at login
  const id = randomBytes(32).toString("base64url");
  sessions.set(id, {
    userId,
    expiresAt: Date.now() + 30 * 60_000,
    absoluteExpiresAt: Date.now() + 8 * 60 * 60_000,
  });
  res.cookie("sid", id, { httpOnly: true, secure: true, sameSite: "lax" });
}

function currentUser(req: Request): string | null {
  const s = sessions.get(req.cookies.sid);
  if (!s || s.expiresAt < Date.now() || s.absoluteExpiresAt < Date.now()) { // unknown or expired
    sessions.delete(req.cookies.sid); // a real store also needs a time to live, for ids nobody sends again
    return null;
  }
  s.expiresAt = Date.now() + 30 * 60_000; // slide the idle timeout; the absolute cap never slides
  return s.userId;
}

// Logout deletes the server's copy, so the cookie in the browser is now worthless.
function logout(req: Request) {
  sessions.delete(req.cookies.sid);
}
```

```typescript summary="TypeScript — a magic link whose session state lives on the server"
import { createHash, randomBytes } from "node:crypto";

interface Session { flowId: string; personaId: string; expiresAt: number; usedAt: number | null }
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// The onboardee has no account: the link IS the session. Storing only its hash
// is what lets the server expire, spend and revoke it — a self-validating token could expire but not be spent or revoked early without a store.
class SessionStore {
  private byHash = new Map<string, Session>();
  constructor(private readonly ttlMs = 48 * 60 * 60_000) {}

  create(flowId: string, personaId: string): string {
    const token = randomBytes(32).toString("base64url"); // only the onboardee holds this
    this.byHash.set(sha256(token), { flowId, personaId, expiresAt: Date.now() + this.ttlMs, usedAt: null });
    return token;
  }
  // Opening the page only checks the link, so the upload can still use it.
  validate(token: string): Session | null {
    const s = this.byHash.get(sha256(token));
    if (!s || s.usedAt || s.expiresAt < Date.now()) return null; // spent, expired or unknown
    return s;
  }
  // The completed upload spends it: single use. Two uploads can both pass validate, so commit
  // an upload only if this returns true. In a shared store, make it one atomic update.
  consume(token: string): boolean {
    const s = this.validate(token);
    if (!s) return false;
    s.usedAt = Date.now();
    return true;
  }
  // Resend: the new link supersedes the old one the instant it is issued.
  rotate(flowId: string, personaId: string): string {
    for (const [hash, s] of this.byHash) if (s.flowId === flowId) this.byHash.delete(hash);
    return this.create(flowId, personaId);
  }
  destroy(token: string): void { this.byHash.delete(sha256(token)); }
}
```

## In the wild
<!--meta block=wild-->

- **Django session framework** — Ships with Django; `login()` calls `cycle_key()` against fixation, and `SESSION_ENGINE` picks a database, cache or signed-cookie store. {#wild-django-sessions}
- **Spring Session** — Swaps the `HttpSession` for a `SessionRepository` on Redis or Java database connectivity, so any instance can read or revoke sessions. {#wild-spring-session}
- **express-session** — Express team middleware; signs the id cookie, keeps state in a pluggable store such as connect-redis, and `req.session.regenerate()` rotates the id. {#wild-express-session}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Idle (sliding) timeout** — How long a session survives without activity before it expires. It sets the window an abandoned session on a shared machine stays usable. The example uses 30 minutes; shorten it for high-risk apps.
- **Absolute maximum session lifetime** — A hard cap on total session age regardless of activity. It bounds the worst case for a stolen identifier, because sliding renewal alone never ends an active session. The example uses 8 hours.
- **Cookie security flags (HttpOnly, Secure, SameSite)** — HttpOnly keeps script from reading the identifier, Secure keeps it off plaintext HTTP, SameSite limits cross-site sending. These decide which channels the handle can reach at all.
- **Session ID entropy** — Bytes of cryptographically strong randomness in the identifier. The identifier is a secret, so size it like one rather than like a database key. The example uses 32 bytes (256 bits).
- **Store model (server-side or stateless signed token)** — A server-side store allows deletion mid-session; a signed token validates without a lookup. This is the revocability-versus-dependency choice, and it is the one that shapes everything else.

### Signals to watch
<!--meta polarity=signal-->

- **Active session count / store size** — Live sessions the store holds; the count drives store memory and latency. A sharp climb can mean a flood of sign-ins. It can also mean bots, if your framework stores anonymous sessions.
- **Session store latency** — Time to read and validate a session, paid on every authenticated request. Its tail latency is user-facing latency across the whole product.
- **Expired / invalid session rate** — Requests bounced for an expired or unknown identifier. A spike can mean a timeout misconfiguration, a store flush, or someone guessing ids.
- **Concurrent sessions per user** — How many simultaneous sessions one account holds. An unusual jump for one user can mean stolen credentials or a shared account. A replayed stolen id adds no session, so also look for one id used from two networks or devices at once.

### Failure modes under load
<!--meta polarity=failure-->

- **Session store outage** — Every authenticated request reads the store, so an outage logs every user out at once or hangs their requests. A cache incident becomes an authentication outage.
- **Leaked store or signing key** — A leaked signing key lets an attacker forge signed tokens until every verifier refuses it. Rotate it and drop the old key at once, which also signs every user out. A leaked store exposes live ids, so delete every session at once. Store only a hash of each id, so a leaked copy holds no usable id.
- **Stateless token cannot be revoked before expiry** — A compromised signed token stays valid until it expires, because there is no record to delete. Forced logout and mid-session lockout then need a denylist.
- **Sliding session with no absolute cap** — Every request renews the idle timeout, so a hijacked session stays alive. Set the absolute cap and watch for sessions that outlive it.
- **Missing rotation at login (session fixation)** — The identifier is not regenerated after authentication. An attacker who planted a known id before login is then signed in as the victim, because that id is now authenticated.
- **Identifier leaked through a URL** — Copies of the id stay in logs, browser history and shared links. Anyone who reads a copy can use the session until it expires or is revoked. Check that no route accepts or emits one, except an expiring single-use link.

### Readiness checklist
<!--meta polarity=check-->

- Session identifiers come from a cryptographically secure random generator — the framework default was read and confirmed, not assumed
- HttpOnly, Secure and SameSite were verified on a real response from the production configuration, not only in source
- The session id is regenerated at login and on any privilege change, and the old one stops working immediately
- An absolute lifetime is configured alongside the idle timeout, and a session was watched actually expiring under continuous activity
- Revocation was exercised end to end — a live session killed and the next request rejected — for whichever model you chose
- No route accepts or emits the session id in a URL, except an expiring single-use link, checked against the routing table rather than remembered

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Auth & Access](../../themes/auth-and-access.md) — Carry identity safely across requests {#fluency-auth-and-access}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Authentication Enforcer](./authentication-enforcer.md) — Authenticate, then carry a secure session
- [Federated Identity](../distributed/coordination/federated-identity.md) — Federation authenticates once; the session carries that identity forward
- [Authorization Enforcer (RBAC)](./authorization-enforcer.md) — Carries the subject and roles each check reads
- [Identity Is the Perimeter](../../principles/identity-as-perimeter.md) — Session handling is the part most often written badly in-house
- [External Configuration Store](../distributed/coordination/external-configuration-store.md) — The deliberate split: routine settings centralised, secrets kept somewhere built for them
- [Stateless Service](../distributed/routing/stateless-service.md) — A shared session store is what lets any instance serve a signed-in user.
- [Least Privilege](./least-privilege.md) — Least privilege scopes what a session may do

**Alternative to**

- [Identity providers](../../comparisons/identity-providers.md) — Once several apps share users, or a buyer asks for single sign-on, an identity provider replaces it
- [Sticky Session](../distributed/routing/sticky-session.md) — A shared store lets any instance serve the session, so no client needs pinning

**Demonstrated by**

- [Persona Identification & Sanction Check](../../designs/persona-identification.md) — a session designed around a person who will never register: a single-use link for 48 hours, spent by the upload, not a logout

**Implemented by**

- [Identity & Access](../../capabilities/identity.md) — Hosted identity services keep the session and hand your app a token, so you do not build the store.

<!-- relationships:end -->
