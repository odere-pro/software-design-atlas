---
title: Real-Time Updates
description: "Pushing fresh data to clients the moment it changes, without them asking"
area: themes-data
owner: Oleksandr Derechei
tags: [event-driven, latency, state-management]
status: stable
aliases: [push notifications, live updates, server push, realtime updates, websocket, server-sent events, SSE, live feed, real-time]
asks: [How do I make new messages appear in the browser instantly instead of polling the API every few seconds?, Which techniques let a server send news to an open web page without the user hitting refresh?, How can my app show new things right away without people having to reload the page?, How do I route an event to whichever node holds that user's open socket across a 20-server chat fleet?]
---

# Real-Time Updates

Ordinary HTTP is request and response: the client asks, and the server answers. Real-time updates go the other way: the server sends a change to a connected browser or app soon after it happens. You solve two questions separately. Which protocol carries the change to the client? How does an event reach the one server that holds that client's connection?

## The question
<!--meta block=description-->

Real-time updates push changes to clients the moment they happen. Two people edit one document, and each expects the other's keystroke within milliseconds. In an ordinary HTTP exchange only the client can ask, and a million clients that poll every second can overload the servers. This theme splits the problem into two hops. One is the protocol that delivers a change to the client. The other is the path that carries an event to the server holding that connection.

## Explained
<!--meta block=explain-->

Real-time updates push a change to a client the moment it happens, instead of the client asking again and again. An ordinary web request starts with the client, so you first choose how to push. Then you choose how an event raised on one server reaches the server holding that client's connection. Polling on a timer is enough when a few seconds of delay is fine. [Server-sent events](../patterns/messaging/server-sent-events.md), a one-way stream, fit feeds and dashboards, and a [WebSocket](../patterns/messaging/websocket.md), a two-way connection, fits chat and shared editing. Any push method makes the connection stateful, because one server holds the socket in memory. One way to reach that server is [publish-subscribe](../patterns/messaging/pubsub.md): each server subscribes to a broker, a middle service that forwards each event to subscribed servers. Another is to assign each user, room or document to one server by [hashing](../patterns/distributed/routing/consistent-hashing.md). The broker is the better default when per-connection state is cheap to rebuild.

- **One more system.** A clustered broker can still drop events. Number events, so clients can spot a gap and fetch missed ones from a store.
- **Reconnect storms.** A server with 50,000 sockets cannot be redeployed quietly. Drain it gradually, and have clients retry after a random delay.
- **Held connections.** Sockets use memory and file handles. Load-test one server for its cap, keep headroom for reconnects, and size the fleet from it.

**Example.** A chat app has 1,000,000 users on 20 servers, 50,000 sockets each. Polling the database every 10 s would cost 100,000 reads a second, mostly empty. With WebSockets and a broker, a message to a room is published once, and only the servers with members of that room forward it. Any server can take any user, so least-connections balancing is enough. The cost is the broker, and a client that reconnects must catch up on missed messages from the store.

## The tradespace
<!--meta block=tradespace-->

Once the client protocol is chosen, the hard part is the second hop. Any protocol that pushes (long-polling, server-sent events (SSE), WebSocket) makes the connection stateful: one server holds this client's socket in local memory. An event can start on some other server. Which server holds this connection, and how does the event get there? Three answers trade delivery speed, operating cost and pinned state.

**Poll the store.** Writers persist updates to a database. The connection-holding servers query it for "anything newer than X." All state stays in the store and you run no broker. If every client polls the store, the load you pushed to avoid comes back. If only the connection-holding servers poll, reads scale with the server count. In both cases the delay is the poll interval. Reach for it only when near-real-time is good enough.

**Hash the connection to an owning server.** A coordination service assigns each user, room or document to a specific server. Senders look up that server and forward the event directly. Plain `hash(user) % N` works until you change `N`. A scale event then reshuffles nearly every connection into a reconnect storm. **Consistent hashing** fixes this: only the connections in the affected ring segment move. Choose it when per-connection state is expensive to rebuild, such as a live editing session that has loaded a document. Hash the document id, so its editors share one server. Slack combines this answer with the next one. Consistent hashing gives each channel one channel server, and separate gateway servers hold the sockets and subscribe to the channels their clients need. The cost of pinning is that each scale event becomes a planned migration. If the owning server dies, the coordination service reassigns its ring segment. Events sent to it meanwhile are lost unless a store can replay them.

**Broadcast over pub/sub.** A broker sits in the middle. Connection-holding servers hold sockets but no ownership map or application state. Each subscribes to the topics for the clients it holds. A publish fans out to every subscribed server, which forwards to its own clients. A client can connect to any server, because the broker does the routing. Pub/sub is the best default. The price is one more hop, and a broker that can become a bottleneck and, unless it is clustered, a single point of failure. Pub/sub without stored messages, such as Redis Pub/Sub, never resends. A client that reconnects, or a server in the middle of a redeploy, misses events published meanwhile. So pair the broker with a store and resume from the last-seen event id. A client that stays connected can miss an event too. Number the events, so that it sees the gap at the next one and reads the store. Behind a broker an open WebSocket needs no sticky session. Long-polling needs one when the server keeps the session in memory, because each poll must reach that server.

Two problems grow with scale. The first is **scaling stateful connections**. A stateless request handler can be added or killed freely. A server holding many thousands of open sockets cannot be redeployed without dropping and reconnecting every client or handing live connections off. The common answer is to terminate connections in a thin, dedicated tier and keep the rest of the system stateless behind it. The second is **celebrity fan-out**: when one write must reach millions of simultaneous subscribers, one sender looping over them all is too slow. The broadcast above already splits the work, because each server sends to its own clients. When one sender cannot reach all those servers in time, add a relay tier between them. Discord uses relays for large communities: one process per community passes events to relays, and each relay serves up to 15,000 sessions. The [Facebook Live Comments](../designs/fb-live-comments.md) case study routes a video's viewers to few servers and caps the comments shown. In two more case studies, [Online Chess](../designs/online-chess.md) pins each game to one owning server, and [Robinhood](../designs/robinhood.md) streams live prices over SSE.

```mermaid caption="How does an event reach the one server that holds a given client's connection, and what does each answer cost?"
flowchart TB
    D{"How does an event reach the server holding this client's socket?"}
    D -->|"near-real-time is fine"| P["Poll a shared store"]
    D -->|"connection state is costly to rebuild"| H["Pin each user, room or document to an owning server by consistent hashing"]
    D -->|"connection state is cheap"| B["Broadcast over pub/sub"]
    P -->|"costs"| P2["Delay of up to one poll interval, and reads on the store"]
    H -->|"costs"| H2["Every scale event is a planned migration"]
    B -->|"costs"| B2["One more system to run, and replay of missed events"]
```

## Patterns behind both hops
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Long Polling](../patterns/messaging/long-polling.md) {#tour-long-polling}

The simplest push, with no new protocol. The client holds a request open until news or a timeout, then asks again. Most proxies and clients accept it if the hold time stays under their idle timeout. Choose it for occasional updates, or as the fallback when a better transport is blocked. The cost is a request per message.

**Runs as:** Amazon SQS long polling, Socket.IO, Telegram Bot API getUpdates, HashiCorp Consul blocking queries.

### [Server-Sent Events](../patterns/messaging/server-sent-events.md) {#tour-server-sent-events}

One HTTP response stays open, and the server sends each event on it. The browser's `EventSource` reconnects by itself and sends the last event id back, so a server that keeps recent events can resume the stream. Many artificial intelligence (AI) APIs stream answers in this format in reply to a POST. `EventSource` cannot send one, so there you write the reconnect. The limit is one direction and text only.

**Runs as:** WHATWG HTML Standard, Mercure, Anthropic Messages API streaming, OpenAI API streaming.

### [WebSocket](../patterns/messaging/websocket.md) {#tour-websocket}

When both sides send often, upgrade the connection so that each side can send at any time. The socket lives on one server, so an event from another server needs a broker or an owner lookup (a hash ring) to reach it. The protocol has no reconnect, no replay from a last-seen event id and no cap on the send queue of a slow client. Take them from a library where it has them, and build the rest.

**Runs as:** Socket.IO, Amazon API Gateway, Discord Gateway, Cloud Run, Phoenix Channels.

### [Publish-Subscribe](../patterns/messaging/pubsub.md) {#tour-pubsub}

The default answer to the server-side hop. A writer publishes an event to a topic without knowing who holds the affected connections. The broker routes it to every server subscribed on behalf of a listening client. Each connection server needs its own copy of the event, so give each its own subscription (on Kafka, its own consumer group).

**Runs as:** Apache Kafka, Amazon SNS, Amazon Simple Notification Service (SNS), Azure Service Bus, Google Cloud Pub/Sub.

### [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) {#tour-consistent-hashing}

When a connection carries state that is costly to rebuild, pin each user, room or document to an owning server. Its events then go there directly. With consistent hashing, adding or removing a server moves only the connections in the affected ring segments, not nearly all of them.

**Runs as:** Apache Cassandra, Akamai, Ketama, Envoy.

### [Sticky Session](../patterns/distributed/routing/sticky-session.md) {#tour-sticky-session}

An open socket stays on its server, because the [load balancer](../patterns/distributed/routing/load-balancer.md) cannot move it without breaking the link. Session affinity is for clients that come back with a new request. It returns a long-polling or reconnecting client to the instance that holds its state in memory. Socket.IO's long-polling needs it even behind a broker. It never carries events to the socket's server: the broker or the owner lookup does that.

**Runs as:** HAProxy, ALB, NGINX, Application Gateway, AWS Elastic Load Balancing.

### [Fan-out](../patterns/messaging/fan-out.md) {#tour-fan-out}

One event often has to reach many connections, such as every viewer of a live comment thread. The broker copies the event to each connection server, and each server copies it to its own clients. When one sender cannot reach every server in time, add a relay tier between them.

**Runs as:** Amazon SNS → SQS fanout, Azure Service Bus topics, RabbitMQ fanout exchange, Pub/Sub, NATS.

### [Stateless Service](../patterns/distributed/routing/stateless-service.md) {#tour-stateless-service}

Open sockets are the hard part to scale, so confine them to a dedicated connection tier. Keep identity and history in shared stores, and application logic in stateless services behind that tier. You can then deploy those services without dropping a socket; only the connection layer holds long-lived state.

**Runs as:** Spring Session, AWS Lambda, Kubernetes.

<!-- tour:end -->

## How to decide
<!--meta block=decide-->

Pick the client protocol by direction and frequency. Then pick the server-side hop by how costly the connection state is to rebuild and how many subscribers one event must reach. Start at the simplest row that meets the requirement. Escalate when store reads, delivery delay or sockets per server pass what the requirement or a load test allows.

| When the update is… | Client protocol | Server-side hop |
| --- | --- | --- |
| Useful even a few seconds late | Simple polling | Poll a shared store |
| Occasional and one-off (e.g. a payment result) | [Long-polling](../patterns/messaging/long-polling.md) | Poll a shared store |
| One-way server→client stream (feeds, dashboards) | [Server-Sent Events](../patterns/messaging/server-sent-events.md) | [Publish-Subscribe](../patterns/messaging/pubsub.md) broadcast |
| Bidirectional and high-frequency (chat, collaborative editing) | [WebSocket](../patterns/messaging/websocket.md) | [Publish-Subscribe](../patterns/messaging/pubsub.md), or [consistent hashing](../patterns/distributed/routing/consistent-hashing.md) when the connection state is costly to rebuild; add [sticky session](../patterns/distributed/routing/sticky-session.md) only for a long-polling fallback that keeps its session in server memory |
| One source watched by millions (celebrity, live event) | SSE or WebSocket | Broadcast, plus a relay tier ([fan-out](../patterns/messaging/fan-out.md) in tiers) when one sender cannot reach every connection server in time |
| Peer-to-peer, lowest latency, or audio/video in a small call | WebRTC (no page here covers it) | A signaling server, which helps peers find each other, and a TURN server, which relays traffic when no direct connection works. A large call also needs a media server |
| Holding millions of long-lived sockets at scale | Any push protocol | Hold them in a thin connection tier, or a managed WebSocket gateway, and keep the services behind it [stateless](../patterns/distributed/routing/stateless-service.md) |

## Related areas
<!--meta block=siblings-->

- [Streaming](./streaming.md) — Streaming processes unbounded events on the server, in producer/consumer pipelines. This theme delivers the resulting changes to a browser or app. The two can share a pub/sub broker.
- [Scalability](./scalability.md) — The difficulty is holding millions of stateful connections at once. Statelessness, consistent hashing and fan-out let the connection fleet grow.
- [Handling Spikes](./spike-handling.md) — Live features spike hardest: a viral moment floods the connection tier and the fan-out layer at once, the load the [celebrity problem](../hazards/hot-key.md) describes.
- [Long-Running Tasks](./long-running-tasks.md) — Give the caller a job id at once, instead of holding a request open for the result. This theme pushes the result to the client; that one lets the client fetch it.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Often confused with**

- [Streaming](./streaming.md) — Server-side processing of event streams, not delivery to the client

<!-- relationships:end -->
