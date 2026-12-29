---
title: WebSocket
description: "A two-way connection upgraded from HTTP (RFC 6455); either side sends at any time, at the cost of server-held connection state"
area: messaging
owner: Oleksandr Derechei
tags: [messaging, latency, state-management]
status: stable
aliases: [WS, WSS, web socket, websockets, RFC 6455, full-duplex, bidirectional channel]
solves: [chat or live editing sends many small messages a second and one request per message is too slow, a user is connected to server A but the event happens on server B and never reaches them, the load balancer sends a returning client to a server that does not hold its open connection, a slow client falls behind on a live connection and the server memory grows until it crashes]
asks: [How do I keep one connection open so the browser and server can both send messages whenever they like?, What is the browser technology for a persistent link where the server can push and the client can talk back?, How does a game in my browser keep sending and getting moves without asking again and again?, "After a 101 upgrade gives us frames in both directions, how do we handle heartbeats, reconnects and cross-node fan-out?"]
---

# WebSocket

WebSocket upgrades an HTTP connection into a persistent two-way channel (RFC 6455) where client and server send messages to each other at any time, with no request needed for each.

## What it is
<!--meta block=description-->

A WebSocket is an HTTP connection that both sides agree to upgrade into a long-lived two-way channel of small framed messages, text or binary. Either side can send at any moment. It suits chat, games and shared editing, where frequent messages each way make a request per message wasteful.

## Explained
<!--meta block=explain-->

The client sends a GET asking to upgrade, the server answers 101 (RFC 6455, 2011), and the same connection then carries small frames in both directions until one side closes it. Over HTTP/2 and HTTP/3 the socket opens with an extended CONNECT request instead and runs as one stream of a shared connection (RFC 8441, RFC 9220). Choose it over Server-Sent Events when the client also sends often, as in chat, games or shared editing. Choose it over long polling when messages are frequent, because a frame costs a few bytes where a request costs full headers.

- **Server-bound state.** Carry events over a shared bus, or route each room to one server.
- **No reconnect or replay.** Write backoff and resume-from-id yourself, and keep recent messages by id, since a plain bus cannot replay a gap.
- **No backpressure.** Cap each client's output buffer and disconnect slow readers.
- **Liveness and deploys.** Send pings so dead peers are found, and stagger restarts, since a deploy drops every socket on a server.

**Example.** A chat app runs on 4 servers with 100,000 users, so each server holds about 25,000 sockets. Ana is on server 1 and Raj on server 3. Raj sends a message, server 3 publishes it to the topic room-42, and server 1 is subscribed, so it writes the frame to Ana. Without the bus, the message would reach only users on server 3. Server 1 restarts for a deploy and drops 25,000 sockets, so clients reconnect after a random 1 to 10 s delay and ask for messages after their last id.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a message reach a user whose socket is on another server?"
flowchart LR
    C["Client"]
    subgraph A["Server A"]
        S[("Open socket")]
    end
    Bus["Message bus"]
    B["Server B"]
    C -->|"1 GET, Upgrade websocket"| S
    S -->|"2 101 Switching Protocols"| C
    B -->|"3 publish to user topic"| Bus
    Bus -->|"4 deliver to A"| S
    S -->|"5 frame to client"| C
```

1. The client sends an HTTP GET with the upgrade headers. Your auth check runs here, on the handshake.
2. The server answers 101 and the connection changes protocol. It stays open.
3. Another server, a job or a user's action publishes a message for this user to a topic.
4. The server holding the socket is subscribed to that topic and receives the message.
5. It writes a frame down the socket. The client can send frames back on the same connection at any time.

```mermaid caption="What keeps the connection honest, and what happens when it dies?"
sequenceDiagram
    autonumber
    participant C as Client
    participant S as Server
    C->>S: upgrade handshake
    S-->>C: 101 Switching Protocols
    C->>S: frame, message 1
    S-->>C: frame, message 2
    S->>C: ping
    C-->>S: pong
    Note over C,S: link dies, no pong arrives
    S->>S: close socket, free its state
    C->>S: reconnect after backoff, resume from last seen id
```

## Variations
<!--meta block=variations-->

- **Bus-backed stateless tier** — any server accepts any client, and a [publish-subscribe](./pubsub.md) bus carries each event to the server that holds the target socket. Scale-out is easy, and a server keeps no per-user state beyond its sockets, like a [stateless service](../distributed/routing/stateless-service.md).
- **Sticky routing** — the [load balancer](../distributed/routing/load-balancer.md) pins each client to one server, with a [sticky session](../distributed/routing/sticky-session.md) cookie or a hash of a user id. Per-user state stays in that server's memory, but an event raised on another server still needs the bus. Hash a room or document id instead and the whole room shares one server, so room traffic needs no bus. A deploy or a crash disconnects everyone pinned to the server.
- **Rooms and channels** — clients join named groups, and a message to the group is [fan-out](./fan-out.md) over the sockets that joined. Chat servers use this shape.
- **Subprotocol on top** — the handshake can name a subprotocol, such as STOMP or a JSON message format, so both ends agree on message types, acknowledgements and ordering.
- **Fallback transport** — a library drops to [long polling](./long-polling.md) when a proxy blocks the upgrade. SignalR tries WebSocket, then Server-Sent Events, then long polling; Socket.IO opens on long polling and upgrades to WebSocket when it can.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Both directions, one connection** — client and server each send whenever they like, so chat, games and shared editing need no second channel.
- **Low overhead per message** — after the handshake a frame adds a few bytes of header, not a full set of HTTP headers.
- **Low latency** — a message is on the wire at once, with no request round trip or polling gap.
- **Text and binary frames** — you can send compact binary data directly, which a text-only stream cannot.

### Cons
<!--meta polarity=con-->

- **Stateful servers** — each socket lives on one server, so you need a bus or routing by room to reach it, and a deploy drops its connections.
- **No built-in reconnect or replay** — after a drop you write reconnect, backoff and resume-from-id yourself, or a client misses messages.
- **No automatic backpressure** — a fast sender can fill a slow reader's buffer, so you bound queues and drop or disconnect slow clients.
- **Costs at the edge** — each socket is a held connection that load balancers, proxies and idle timeouts must allow, and a connection flood is a denial-of-service route.
- **Handshake auth and Origin** — a browser sends no custom headers on the upgrade, so authenticate by cookie or a first message. Check the Origin header, or any site can open a socket with the user's cookies.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Both sides send often** — chat, multiplayer games or collaborative editing send many small messages a second in each direction.
- **Latency is the product** — trading screens and live cursors need a message delivered in milliseconds, not after a request cycle.
- **You send binary data** — audio, game state or compact protocol frames fit binary frames and not a text-only stream.

### Avoid when
<!--meta polarity=avoid-->

- **The server only pushes** — a feed or dashboard gets automatic reconnect and a resume id from [Server-Sent Events](./server-sent-events.md), so you keep a window of recent events but run no two-way protocol.
- **Updates are rare** — a held socket per client for one event an hour is waste, so use [long polling](./long-polling.md) or plain polling.
- **Game or media traffic tolerates loss** — one ordered stream makes a lost packet [stall every frame behind it](../../hazards/head-of-line-blocking.md), so use WebTransport over HTTP/3, whose datagrams and independent streams skip the wait.
- **You cannot keep connections open** — serverless functions and some proxies end long connections, so use [long polling](./long-polling.md) or a managed gateway that holds them.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Jittered reconnect with a resume id** — A deploy restarts server 1 and drops 25,000 sockets at once. Each client waits a random 1 to 10 s before it reconnects, so the clients do not form a [thundering herd](../../hazards/thundering-herd.md). Each one asks for messages after its last id.
- **A capped send buffer per client** — A fast room sends faster than one client on a weak network can read. Cap that client's output buffer and disconnect it when the buffer is full, which is the [backpressure](../concurrency/backpressure.md) the protocol does not give you. The slow reader reconnects and resumes, and server memory stays bounded.
- **Binary frames for game state** — A multiplayer game sends many small state updates a second in each direction. Send them as binary frames, so each update carries a few bytes of header and compact game state. A request per update would carry a full set of HTTP headers and a round trip each time.

### Bad
<!--meta polarity=bad-->

- **A socket for a push-only dashboard** — Your dashboard only receives updates and never sends. [Server-Sent Events](server-sent-events.md) give automatic reconnect and a resume id, so you keep a window of recent events and run no two-way protocol.
- **A held socket for one event an hour** — Each client holds a socket open all day to receive about one event an hour. Every quiet socket holds a slot at each load balancer and proxy, and idle timeouts close it unless you send pings. Use [long polling](long-polling.md) or plain polling instead.
- **Sockets on serverless functions** — Your handlers run as serverless functions, and some proxies on the path end long connections, so clients drop and reconnect over and over. Use long polling, or a managed gateway that holds the connections and calls your backend per message.
- **A cookie-authenticated socket with no Origin check** — The upgrade carries the user's cookie, and the server checks nothing else. Any site the user visits can then open a socket with that cookie and act as the user. Check the Origin header on the handshake, and re-check the token on a timer, since it can expire while the socket stays open.

## Use cases
<!--meta block=usecases-->

- **Collaborative document editing** — Several editors type into one document, and each edit goes out to the others at once. Each editor holds one socket to the server that owns the document, as in the [Google Docs design case study](../../designs/google-docs.md).
- **Chat rooms with many members** — Users join named rooms, and a message to a room reaches every member. Each server [fans the message out](fan-out.md) over its sockets in that room, and a [publish-subscribe](pubsub.md) bus carries it to the other servers first.
- **Trading screens and live cursors** — A price or a cursor position goes on the wire the moment it changes, so the screen shows it within milliseconds on a healthy connection. A held socket that a proxy or idle timeout closes loses that speed until it reconnects.
- **Streaming audio from the browser** — The page records and sends audio while the user speaks, so the server gets chunks as they are captured. Binary frames carry each chunk directly, and you skip encoding it as text. The client also needs a reconnect path, since a dropped socket loses audio in flight.
- **Clients behind proxies that block the upgrade** — Some of your users sit behind proxies that refuse the upgrade. A fallback library still reaches them over long polling.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a Node server with rooms, heartbeat and slow-client cut-off, using the ws library"
import { WebSocketServer, WebSocket } from "ws";

const wss = new WebSocketServer({ port: 8080 });
const rooms = new Map<string, Set<WebSocket>>();
const alive = new WeakSet<WebSocket>();

wss.on("connection", (ws, req) => {
  const room = new URL(req.url!, "http://x").searchParams.get("room") ?? "lobby";
  (rooms.get(room) ?? rooms.set(room, new Set()).get(room)!).add(ws);
  alive.add(ws);
  ws.on("pong", () => alive.add(ws));              // peer answered the ping
  ws.on("error", console.error);                   // without this, one bad frame ends the process
  ws.on("message", (data, isBinary) => {           // fan out to the room
    for (const peer of rooms.get(room)!) {
      if (peer === ws || peer.readyState !== WebSocket.OPEN) continue;
      if (peer.bufferedAmount > 1_000_000) peer.terminate(); // slow reader
      else peer.send(data, { binary: isBinary });
    }
  });
  ws.on("close", () => rooms.get(room)!.delete(ws));
});

setInterval(() => {                                // heartbeat every 30 s
  for (const ws of wss.clients) {
    if (!alive.has(ws)) { ws.terminate(); continue; }
    alive.delete(ws);
    ws.ping();
  }
}, 30_000);
```

## In the wild
<!--meta block=wild-->

- **Socket.IO** — Since 2010; a Node.js library with rooms that opens on long polling and upgrades to WebSocket when the path allows. {#wild-socketio}
- **Discord Gateway** — Gateway v10; clients hold a WebSocket for real-time events and must send a heartbeat every `heartbeat_interval` milliseconds. {#wild-discord}
- **Phoenix Channels** — Since Phoenix 1.0, 2015; the Elixir framework runs topic-based channels over WebSockets that connect clients across nodes. {#wild-phoenix}
- **Amazon API Gateway WebSocket APIs** — Since December 2018; a managed service holds the connections and calls your backend for each message. {#wild-apigw}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **ping interval and timeout** — How often the server pings and how long it waits for the pong before it closes the socket. Keep the interval well below the shortest proxy idle timeout on the path; the sketch pings every 30 s.
- **max message size** — A cap on one frame or message, so one client cannot make the server allocate large buffers.
- **send buffer limit** — The queued output allowed per connection before you drop messages or disconnect the client. The sketch cuts at 1,000,000 bytes; size it from your largest message times how many you allow queued.
- **reconnect backoff with jitter** — The client delay after a drop, randomised so a restart does not trigger a synchronised wave.
- **replay window** — How many messages or seconds of history per room the server keeps for resume-from-id; a client that asks for an older id gets a full resync.

### Signals to watch
<!--meta polarity=signal-->

- **open connections per node** — The main capacity number; each socket takes memory and a file descriptor, so set the alert from the limit you measure on one node under load.
- **connects and disconnects per second** — A rise after a deploy or a network fault shows churn and the reconnect wave.
- **output buffer size per connection** — Growing buffers show slow clients before they exhaust a node's memory.
- **message delivery latency** — Time from publish to frame written; it should stay in milliseconds, and bus lag shows here first.

### Failure modes under load
<!--meta polarity=failure-->

- **reconnect storm** — A deploy or balancer reset drops many sockets, and all clients return at once, overloading the auth and handshake path.
- **slow reader** — A client that cannot keep up makes queued output grow until the node runs out of memory.
- **idle timeout cuts the socket** — A proxy or balancer closes a quiet connection. Without pings, clients look connected until their next send fails.
- **lost messages across a reconnect** — A WebSocket does not replay by itself, so messages sent while the client was away are gone unless the app resumes from an id.

### Readiness checklist
<!--meta polarity=check-->

- Authenticate during the handshake and check the origin
- Ping and pong detect dead peers before the idle timeout fires
- Output buffers and message sizes have limits
- Clients reconnect with jittered backoff and resume from the last id
- Balancer and proxy timeouts allow long-lived connections
- Deploys drain connections gradually instead of dropping them together

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Real-Time Updates](../../themes/realtime-updates.md) — Two-way connection that the infrastructure must hold open {#fluency-realtime-updates}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Publish-Subscribe](./pubsub.md) — A bus carries each event to the server that holds the target socket.
- [Sticky Session](../distributed/routing/sticky-session.md) — Pinning a client to one server keeps its socket and per-user state together.
- [Fan-Out](./fan-out.md) — A message to a room is fan-out over the sockets that joined it.
- [Stateless Service](../distributed/routing/stateless-service.md) — A thin connection tier holds the sockets while the rest stays stateless.
- [Retry with Backoff](../distributed/resilience/retry-backoff.md) — The client reconnects after a jittered, growing delay.
- [Backpressure](../concurrency/backpressure.md) — A send-buffer cap is how you push back on a slow reader.
- [Load Balancer](../distributed/routing/load-balancer.md) — Routes the upgrade; its pinning and idle timeouts shape sockets

**Alternative to**

- [Long Polling](./long-polling.md) — Falls back to long polling when the upgrade is blocked.
- [Server-Sent Events](./server-sent-events.md) — Pick WebSocket when the client also sends often.

**Exposed to**

- [Head-of-Line Blocking](../../hazards/head-of-line-blocking.md) — Can fall into head of line blocking when one multiplexed ordered connection lets one slow message delay all the others behind it
- [Thundering Herd](../../hazards/thundering-herd.md) — Can fall into thundering herd when a deploy drops many sockets and every client reconnects at the same instant.

**Demonstrated by**

- [Google Docs](../../designs/google-docs.md) — Collaborative editing holds one socket per editor open to the document's owning server.

**Implemented by**

- [Networking](../../capabilities/networking.md) — Managed connection services hold the open sockets, so your backend handles messages rather than connections.

<!-- relationships:end -->
