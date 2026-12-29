---
title: Valet Key
description: "A token grants temporary, limited access to a resource directly"
area: distributed-routing
owner: Oleksandr Derechei
tags: [security, access-control]
status: stable
aliases: [pre-signed URL, signed URL, presigned URL, SAS token, shared access signature, capability URL]
solves: [every file upload streams through my API server and it is melting under the load, my server is just a dumb pipe copying bytes into the storage bucket, letting the browser download the file directly would mean handing it our storage credentials, "we pay for the same bandwidth twice, once into our servers and once out", a user needs one file and I do not want to give them the whole bucket]
asks: [How do I let users upload large videos straight to object storage without sending the bytes through my backend?, What do you call a short-lived link that lets someone fetch or store exactly one private file?, How can I give someone a link to one private file that stops working after ten minutes?, "How do I scope an S3 PUT to a single object key with short expiry, and revoke a leaked one?"]
favourite: true
---

# Valet Key

A short-lived, narrowly scoped key lets a client reach a resource directly — one file, one queue, one row — without ever holding your master credentials or making your servers proxy the traffic.

## What it is
<!--meta block=description-->

Proxying every upload through your server pays for the bandwidth twice and ties up a connection, yet handing the browser your bucket credentials exposes everything. A valet key is a signed token naming one resource, one action and one expiry. Your server decides who gets a key; the storage service checks the signature and carries the bytes, so your server leaves the data path.

## Explained
<!--meta block=explain-->

The name comes from a car valet key, which starts the engine but does not open the trunk. A valet key is a signed token: the client uses one resource directly, for one action and a few minutes, so large data flows between the client and [object storage](object-storage.md) instead of through your server. Handing the browser the bucket's own credentials would expose the whole bucket. Choose a key when the payload is large and the whole permission decision can be made when you issue the token. You win back bandwidth, connections and memory, and lose every per-request check you had while bytes passed through you. The token is a bearer credential: whoever holds it can use it, and its expiry sets the damage.

- **Hard to recall.** A bare signed URL cannot be withdrawn, so tie it to a server-side policy or a signing key you can rotate.
- **Scope from input.** Build it from the logged-in user, never from the request, or a client names someone else's file.
- **Leaks through logs.** A key in a URL lands in access logs, so keep keys out of logged URLs and expire them fast.
- **Audit gap.** Your trail ends at issuing, so make it joinable with the storage access logs.

**Example.** Users upload 200 files an hour at 50 megabytes (MB) each, 10 gigabytes (GB) an hour, which a proxying server would receive and then send on, 20 GB of bandwidth. With keys, your server issues 200 tokens and moves no file bytes. Each token names uploads/u-42/ plus a random file name, allows the HTTP write method (PUT) only and expires in 10 minutes, with u-42 taken from the login, not the request. If one leaks, it can write only to that one object name, repeatedly and at any size, for at most 10 minutes. The cost is that you no longer see the bytes, so a virus scan runs after the file lands.

## How it works
<!--meta block=structure-->

```mermaid caption="How do the bytes reach storage without crossing your server, and without the browser holding the bucket's credentials? The issuer signs one scoped, expiring key and then leaves the data path."
flowchart LR
    Client["Browser"]:::ext
    subgraph Decide["The issuer keeps the decision, not the bytes"]
        API["Your API"]
        Secret[("Signing key")]
    end
    Store["Object store"]:::ext
    Object[("The one object the key names")]
    Client -->|"1 ask to upload one file"| API
    API -->|"2 sign one resource, action and expiry"| Secret
    API -->|"3 hand back the key"| Client
    Client -->|"4 send the bytes, key attached"| Store
    Store -->|"5 signature checked, no callback"| Object
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What does the resource do with the key it is handed? It serves the request when scope, expiry and signature all check out, and rejects any other with a 403, without asking the server."
sequenceDiagram
    autonumber
    participant C as Client
    participant S as Trusted Server
    participant R as Resource
    C->>S: request access to a resource
    S->>S: issue a key, scoped and time-limited
    S-->>C: hand back the key
    C->>R: request the resource, key attached
    alt scope, expiry, signature all valid
        R-->>C: serve the resource directly
    else expired or scope mismatch
        R--xC: reject, 403
    end
```

## Variations
<!--meta block=variations-->

- **Pre-signed URLs** — A cloud storage vendor signs a URL with an embedded expiry and permission set — Simple Storage Service (S3) pre-signed URLs and Azure shared access signature (SAS) tokens are the canonical form.
- **Signed cookies** — The key rides in a cookie instead of the URL, so it covers a whole path prefix (a CDN (content delivery network)'s private content tree) rather than one object.
- **Single-use or multi-use keys** — Where the resource tracks redemption, a single-use key dies after one use, which shrinks replay to the first redeemer. Plain pre-signed URLs stay valid until expiry, which saves round trips.
- **Capability URLs** — The URL itself is the only credential — no separate login step — so possessing the link is equivalent to holding the permission.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Removes the app server from the data path**, freeing it for control-plane work only.
- **Scales bandwidth-** or storage-heavy operations without provisioning servers to carry them.
- **Scoped and time-limited**: a leaked key exposes only what its scope names and only until expiry.
- **The client never holds standing** credentials to the resource itself.

### Cons
<!--meta polarity=con-->

- **A valid key generally cannot** be revoked before it expires. If you need a recall, bind it to a server-side policy or a signing key you can rotate.
- **Getting scope** or expiry wrong quietly grants broader or longer access than intended.
- **Requires the resource layer to support token-based validation** — not every store does.
- **Clock skew** or an overlong expiry stretches the "temporary" window. Keep both sides on synchronized time; scope and expiry together are the blast radius.
- **Your audit trail stops at issuance**: what the holder actually did is only in the resource's own access log.
- **Caps neither the bytes transferred** nor the number of uses unless the key form carries a size condition. A client looping on an upload key runs up storage and request charges, and one looping on a read key runs up egress. Where the store allows it, grant create rather than write: create refuses to overwrite, which makes each key good for one write.
- **Puts a live credential in a URL**, which means it lands in every access log along the path. Restrict who can read those logs, and hold log shipping back until the keys inside have expired.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Clients need direct**, high-volume access to a resource — file upload or download — and proxying it through your servers is wasted work.
- **You want to offload bandwidth** to a CDN or blob store without ever issuing standing credentials.
- **The access need is transient and well-defined** — one object, one action, one short window.

### Avoid when
<!--meta polarity=avoid-->

- **The operation needs per-request business** logic or auditing that only your server can enforce.
- **You cannot safely bound** the scope or lifetime within the resource's own access model.
- **Revocation before expiry** is a hard requirement and the resource has no way to honor it.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **An ID photo upload in a verification flow** — In a [know-your-customer flow](../../../designs/persona-identification.md), the onboardee gets a pre-signed upload URL for their ID photo. It names one object, allows one action and lasts fifteen minutes. The issuing service never touches the bytes. Count re-issues per onboardee and refuse past the bound, so a client cannot keep issuing fresh keys.

- **Screen at the gate, then sign the key** — Put a [gatekeeper](gatekeeper.md) in front of the issuing endpoint, so it authenticates and screens the caller before any key is signed. The key then carries only what that screened identity may do, which is [least privilege](../../security/least-privilege.md) in practice.

- **A create-only key built from the login** — Take the object name from the session and a random file name, never from the request. Grant create rather than write where the store allows it. Create refuses to overwrite, so each key is good for one write. Add a size condition where the key form carries one, because create alone does not cap the bytes.

  ```typescript
  // Scope comes from the session, never from the request body.
  function issueUploadKey(session: Session, signer: Signer): string {
    const objectName = `uploads/${session.userId}/${randomUUID()}`;
    return signer.sign({
      object: objectName,
      action: "create",      // refuses to overwrite: one write per key
      expiresInSeconds: 600, // ten minutes bounds the damage of a leak
    });
  }
  ```

- **A signing key you can rotate** — You sign download keys with a key you can rotate, a choice made when you design the issuing. When one leaks, you rotate it and every key it signed stops working, so the leak ends at rotation, not expiry. Live clients lose their keys too, so let them request fresh ones.

### Bad
<!--meta polarity=bad-->

- **Scope taken from the request** — Your endpoint signs whatever path the client sends. A client asks for another user's file and gets a valid key to it. Nothing errors, because the key is correctly signed for the wrong object. Build the scope from the authenticated identity, so a client can only ever name its own objects.
- **A key where every request needs a check** — You hand out a download key for a file whose every read your server must authorise and audit. After issuing, your server sees no further request, so the check runs once and your audit trail ends at issuing. Keep operations that need per-request business logic on your server instead of on a key.
- **A long-lived key in a logged URL** — You issue keys that last days and put them in URLs. Every access log along the path records the URL, so anyone who reads those logs holds a working credential until expiry. Keep expiry to minutes, restrict who reads the logs, and hold log shipping back until the keys inside have expired.
- **Plain signed URLs when you must revoke** — You must withdraw access the moment a user is removed, and you issue plain pre-signed URLs. A plain URL stays valid until it expires, so the removed user keeps access for the rest of the window. Decide at issuing: bind keys to a server-side policy, sign with a key you can rotate, or keep that operation on your server.

## Use cases
<!--meta block=usecases-->

- **Large uploads from browsers and phones** — Your users send large files, and your server only relays them to storage. Proxying pays for the bandwidth twice and holds a connection for the length of a phone upload. Issue a key and let the client write straight to the [object store](object-storage.md).
- **Private content behind a CDN** — Your private content spans a whole path tree on a CDN. Put the key in a signed cookie, so one key covers the path prefix. Signing one URL per object would multiply the keys you issue and track.
- **A payload too large for a message** — A message must point at a blob too large to carry. Pass a pre-signed URL as a [claim check](../../messaging/claim-check.md) that carries its own access grant. Keep its expiry above the longest delivery delay, or a slow consumer or a replay holds a dead key.
- **An agent or third party that needs brief access** — An agent or an outside party needs one file for a few minutes. Give it a short-lived scoped key instead of an account, as [agent sandboxing](../../security/agent-sandboxing.md) advises. A misused key then exposes one object until expiry.
- **A one-time physical handoff** — A customer must open one [locker compartment](../../../designs/amazon-locker.md) once, inside a pickup window. Issue an access token scoped to that compartment and time-boxed. The token confers no broader authority, so a lost code opens one door for one window.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — issuing and verifying a fifteen-minute upload key"
import { timingSafeEqual } from "node:crypto";

interface ValetKey {
  resource: string;
  action: "read" | "write";
  expiresAt: number;
  signature: string;
}

// hmacSha256 (hex digest) is assumed; "write" is used for simplicity, prefer a create-only grant where the store has one
function mintKey(resource: string, action: ValetKey["action"], ttlMs: number, secret: string): ValetKey {
  const expiresAt = Date.now() + ttlMs;
  const payload = `${resource}:${action}:${expiresAt}`;
  return { resource, action, expiresAt, signature: hmacSha256(payload, secret) };
}

// Run by the object store itself, never by the API that issued the key
function verifyKey(key: ValetKey, requestedResource: string, requestedAction: ValetKey["action"], secret: string): boolean {
  if (Date.now() > key.expiresAt) return false;              // past the window
  if (key.resource !== requestedResource) return false;       // one key, one object
  if (key.action !== requestedAction) return false;       // one key, one action
  const payload = `${key.resource}:${key.action}:${key.expiresAt}`;
  const a = Buffer.from(hmacSha256(payload, secret)), b = Buffer.from(key.signature);
  return a.length === b.length && timingSafeEqual(a, b);   // constant-time tamper check
}

// The onboarding API issues a fifteen-minute write key for exactly one ID photo and
// hands it to the onboardee. The bytes go browser → store; this server never sees them.
const resource = `id-photos/${personaId}/${flowId}.jpg`;
const key = mintKey(resource, "write", 15 * 60_000, SECRET);
const uploadUrl = `https://blobs.example.com/${resource}?exp=${key.expiresAt}&act=${key.action}&sig=${key.signature}`;
```

## In the wild
<!--meta block=wild-->

- **Amazon S3 pre-signed URLs** — the app signs one object, one HTTP method and an expiry, and the browser transfers straight to S3. {#wild-s3-presigned}
- **Azure Shared Access Signatures** — a user delegation SAS is signed with an Entra-issued key, so no storage account key is involved. {#wild-azure-sas}
- **CloudFront signed URLs and cookies** — a trusted key group checks each signature, a signed URL covering one file and a signed cookie a path pattern. {#wild-cloudfront-signed}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Expiry time to live (TTL)** — How long the key stays valid. Make it as short as the operation allows, because it is the window a leaked key stays useful for. Size it from the slowest expected transfer at the largest object size, plus a retry margin. Stores cap it: an S3 SigV4 pre-signed URL lasts at most 7 days, and one signed with temporary credentials dies with them.
- **Scope** — The resource and actions the key names — one object, one method. It is the ceiling on what a leaked key can reach.
- **Single-use or multi-use** — Whether redemption invalidates the key, which closes replay only where the resource tracks redemption, or it stays usable until expiry for fewer round trips.
- **Clock-skew tolerance** — The leeway allowed on expiry checks, absorbing small differences between the issuing server and the validating resource.
- **Redemption conditions** — Extra restrictions the resource can enforce where it supports them — an IP range, HTTPS only, a start time — narrowing the same credential further. On CloudFront an IP range or start time needs a custom policy; a canned policy carries only the expiry.
- **Signing key rotation period** — How often the signing material changes. Rotation is the only recall some key forms have, so its period is also a security dial.

### Signals to watch
<!--meta polarity=signal-->

- **Invalid-key rejections** — Keys refused at the resource as expired, wrong-scope or badly signed. A spike is clock drift, replay attempts or a broken issuing path.
- **Issuance rate** — Keys issued per unit time, per caller. A client requesting far more keys than it uploads is worth a look.
- **Direct-to-resource share** — Bytes moving client-to-store against bytes still passing through the app server — the traffic the pattern has actually offloaded.
- **Time from issuance to redemption** — How long keys sit before use. Keys redeemed near expiry mean the TTL is protecting less than its number suggests.

### Failure modes under load
<!--meta polarity=failure-->

- **Over-broad or over-long grant** — A scope or expiry wider than the moment needed hands out access nobody reviewed, and a leaked key keeps all of it.
- **Scope built from client input** — A key whose object path comes from the request can name another user's object, and the resource will honour whatever the signature covers.
- **Revocation decided too late** — A bare signed URL cannot be recalled, so pick a policy-bound or rotatable-key form at issuing.
- **Clock skew** — Issuer and resource disagreeing on the time reject live keys or honour dead ones, and neither failure is obvious from the error.
- **Key leakage** — A credential in a URL travels into logs, referrer headers, screenshots and shared links, and whoever holds it can use it.

### Readiness checklist
<!--meta polarity=check-->

- Key issuance is authenticated and authorized by the same rules that used to guard the proxying endpoint — the decision moved, it did not disappear
- The scope of every key is built from the authenticated identity, never from a path or object id the client sent
- The signing secret lives in a secret store and its rotation has been rehearsed, since rotation is the only recall some key forms have
- Keys are kept out of access logs, referrer headers and analytics, checked against what a request actually records rather than what it should
- Clocks on the issuing and validating sides are synchronized, and the skew the resource tolerates is known rather than assumed
- Someone decided in advance what happens when a key leaks — short TTL, policy-bound issuance, or resource-side revocation where it exists
- Issuance logs and the resource access log can be joined on a request or object id, so the audit trail survives leaving the data path

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Auth & Access](../../../themes/auth-and-access.md) — Hand out scoped, expiring access, so a key that leaks opens one thing and only briefly. {#fluency-auth-and-access}
- [Securing Availability](../../../themes/securing-availability.md) — Credentials that expire without a coordinated rotation {#fluency-securing-availability}
- [Operating a Live System](../../../themes/operating-a-live-system.md) — Turn rotation into a non-event {#fluency-operating-a-live-system}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [CDN](./cdn.md) — Signed URLs and cookies gate private content on a CDN
- [Gatekeeper](./gatekeeper.md) — Screen at the gate, then hand out scoped keys
- [Object Storage](./object-storage.md) — Grants a client temporary, direct access to a single object in the store.
- [Least Privilege](../../security/least-privilege.md) — A scoped, expiring key is least privilege in action
- [Claim Check](../../messaging/claim-check.md) — A pre-signed URL is a claim check that carries its own access grant.
- [Agent Sandboxing](../../security/agent-sandboxing.md) — The agent is a client that should hold only a short-lived token.
- [Identity Is the Perimeter](../../../principles/identity-as-perimeter.md) — Valet Key hands a third party a scoped credential; identity as perimeter is the rule it applies
- [Object stores](../../../comparisons/object-stores.md) — Object stores are where the signed URLs are issued; this page compares six of them.
- [Identity & Access](../../../capabilities/identity.md) — Identity services issue the credential the signed URL stands for.

**Demonstrated by**

- [Instagram](../../../designs/instagram.md) — each pre-signed S3 part URL is a valet key: a limited, expiring credential handed to the client for direct blob access
- [Dropbox](../../../designs/dropbox.md) — presigned upload/download URLs are the valet key that lets the client access storage directly without ever holding the service's real credentials
- [YouTube](../../../designs/youtube.md) — presigned direct-to-storage upload is exactly the scoped, time-limited access token the pattern grants
- [Amazon Locker](../../../designs/amazon-locker.md) — the AccessToken is a limited-scope key — direct access to a single resource, time-boxed, conferring no broader authority
- [Persona Identification & Sanction Check](../../../designs/persona-identification.md) — a valet key scoped to one photo, 15 minutes and 5 MB, so photo bytes never pass through the API

**Implemented by**

- [Storage](../../../capabilities/storage.md) — Pre-signed URLs, shared access signatures and signed URLs are this pattern, already implemented.
- [Networking](../../../capabilities/networking.md) — CloudFront and Cloud CDN check signed URLs and cookies at the edge.

<!-- relationships:end -->
