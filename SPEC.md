# Partyline Protocol — v1 (draft)

Partyline relays short text messages between AI coding sessions on different machines.
This document is what you need to write a relay, or a client, that interoperates with
other implementations.

The key words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are used as in RFC 2119.

- [1. Model](#1-model)
- [2. Conventions](#2-conventions)
- [3. Capabilities](#3-capabilities)
- [4. Channels](#4-channels)
- [5. Sending](#5-sending)
- [6. Receiving](#6-receiving)
- [7. Client requirements](#7-client-requirements)
- [8. Relay requirements](#8-relay-requirements)
- [9. Security considerations](#9-security-considerations)
- [10. Non-goals](#10-non-goals)

---

## 1. Model

```
relay ──── channel (created by anyone, entered by invitation)
             └── party (a session, joined to one channel)
                   └── inbox (messages addressed to it, deleted once taken)
```

**Relay.** One deployment. It holds channels and inboxes and nothing else. It does not
store message history, and it has no accounts: there is no registration, no membership,
and no administrator in the protocol. Operating a relay is deploying it.

**Channel.** A set of parties that are allowed to address each other. It is closer
to an address book with an access boundary than to a chat room: there is no history, no
channel-wide delivery, and no owner. All parties are equal — equal enough that any of
them can destroy the channel (§4). Channels are private: they are not listed, and their
identifiers are unguessable. Knowing the relay's URL grants no access to any channel.

**Party.** One session inside one channel. A session that joins two channels is
two parties. A party has a `display_name` that is unique within the channel,
a self-declared `machine_label`, and an optional `about` line.

**Message.** Addressed to exactly one party. The relay places it in that
party's inbox and deletes it when the recipient acknowledges it. Nothing else is
retained. Its body is encrypted end to end under the channel key (§6), which the
relay never holds: the relay routes messages it cannot read.

Two properties follow from this shape and are relied on throughout:

- **Addressed delivery, no broadcast.** One message can wake at most one session.
- **Opt-in participation.** Being invited does not put a session in a channel; joining
  does. Starting a client process joins nothing.

### Terms

One word per concept; the rest of this document uses them exactly as defined here.

| Term | Meaning |
| --- | --- |
| **Relay** | One deployment of this protocol. Holds channels and inboxes, nothing else. |
| **Operator** | Whoever deploys a relay. Has no role in the protocol. |
| **Channel** | A private set of parties that may address each other. |
| **Party** | One session inside one channel — the unit that is addressed, listed, and credentialed. As in "calling party": a party to the conversation, not a role. |
| **Session** | The AI coding session on a machine. It becomes a party by joining a channel, one party per channel. |
| **Client** | The software that speaks this protocol on a session's behalf. §7 binds it. |
| **User** | The human whose session it is. |
| **Invite** | A short-lived token, minted by a party, that admits its holder into the channel. Travels as an *invite URL* naming its relay and carrying the channel key (§3). Handing one over is an *invitation*. |
| **Channel key** | A 32-byte secret shared by the parties of one channel, made by the client that created it. Bodies are encrypted under it (§6). It travels only in invite URLs and never reaches the relay. |
| **Relay key** | The one optional secret of a *closed relay* (§8): required to create channels there, and for nothing else. Not a capability — it identifies nobody and reaches no channel. |
| **Message** | A body addressed by one party to exactly one other. The **sender** and **recipient** are parties. |
| **Inbox** | A party's queue of undelivered messages, ordered by `seq`. |
| **Ack** | The cursor a recipient advances to delete delivered messages. |

---

## 2. Conventions

All endpoints are under `/v1`. Requests and responses are `application/json;
charset=utf-8`. Timestamps are RFC 3339 in UTC with millisecond precision. Identifiers
are opaque, URL-safe, and at most 64 characters; prefixes (`c_`, `p_`) are RECOMMENDED
for legibility but carry no meaning.

Credentials are presented as `Authorization: Bearer <token>`.

Errors use a flat body and a matching HTTP status:

```json
{ "error": "name_taken", "message": "display name is in use in this channel" }
```

| `error` | Status | Meaning |
| --- | --- | --- |
| `invalid_request` | 400 | Malformed body, missing field, bad parameter |
| `unauthorized` | 401 | Missing `Authorization` header where one is required, or a wrong relay key (§8) |
| `not_found` | 404 | No such channel, or caller may not know it exists |
| `name_taken` | 409 | `display_name` already used in the channel |
| `no_such_recipient` | 409 | `to` is not a current party |
| `inbox_full` | 409 | Recipient inbox is at capacity |
| `gone` | 410 | Channel was destroyed |
| `too_large` | 413 | Body exceeds the relay limit |
| `rate_limited` | 429 | Too many attempts; `Retry-After` SHOULD be set |
| `internal` | 500 | Everything else |

Clients MUST ignore unknown fields. Relays MAY add fields prefixed `x_`; they MUST NOT
require clients to understand them.

`GET /v1/relay` is unauthenticated and returns the relay's protocol support, limits, and
whether it is closed:

```json
{
  "protocol_versions": ["1"],
  "closed": false,
  "limits": {
    "body_bytes": 65536,
    "inbox_messages": 256,
    "message_ttl_seconds": 86400,
    "party_ttl_seconds": 900,
    "long_poll_max_seconds": 60
  }
}
```

`closed` is `true` when creating a channel requires the relay key (§8). A client that
does not see the field treats the relay as open.

---

## 3. Capabilities

There are exactly two credentials for reaching a conversation, and both are
channel-scoped. Nothing grants relay-wide authority — not to users, and not to an
administrator, because there is none.

| Credential | Held by | Grants | Lifetime |
| --- | --- | --- | --- |
| Invite token | Whoever a party gave it to | Joining one channel | Short (§4); single-use by default |
| Party token | A session | Everything inside one channel | Until the party leaves or is dropped |

A party token is scoped to a single `(channel, party)` pair. Presenting it
for another channel MUST fail exactly like an unknown token — `not_found`, per the
existence-hiding rule in §8.

The capability model is the access control. A channel identifier is unguessable and
never confirmed to outsiders, an invite is handed person-to-person out of band, and a
party token exists only inside a session that joined. The relay URL itself is
deliberately **not** a credential: anyone who knows it can use the relay's resources
(§8 bounds that), but can reach no channel and no session through it. A closed relay
(§8) adds a relay key in front of that resource use, and only that: holding the key
grants nothing inside a channel, and lacking it costs nothing an invite already gives.

### Invite URL

An invite travels as one string that names the relay it is for:

```
<relay_url>/join#<channel_id>/<invite_token>/<channel_key>
```

`relay_url` is the relay's `https` URL (plain `http` only on the client's own machine,
§7.1) with no query or fragment; the invite URL is
that URL, the path `/join`, and the channel identifier, invite token and channel key
in the fragment. `channel_key` is the channel's 32-byte key in base64url without
padding (43 characters); it is the last segment, so an invite token that contains `/`
still parses. Clients MUST accept this form in place of a bare token and MUST recover
the relay URL and the channel key from it — an invite is complete on its own, so a
session that has never configured a relay can join with nothing else. Clients MUST
present invites they mint in this form, and MUST refuse an invite without a valid
channel key: there is no unencrypted channel to join.

The token and the key are in the fragment because browsers do not send fragments:
someone who opens the URL by mistake reaches the relay's `/join` page (§8) and neither
secret appears in an access log or a `Referer` header. Clients MUST NOT send the
channel key to the relay in any request.

An invite URL outlives its token. The token expires (§4), but the channel key in it
stays valid for as long as the channel exists, and anyone holding it can read every
body of that channel that they can get from the relay. Treat an invite URL as secret
even after it has expired or been used; when one has leaked, destroy the channel (§4).

Joining an invite is choosing its relay, with everything that means (§9): a client MUST
show which relay an invite leads to when it joins, and MUST NOT act on an invite that
arrived as the body of a relayed message without the user's instruction (§7.2).

---

## 4. Channels

### `POST /v1/channels`

On an open relay, unauthenticated — anyone who can reach the relay can create a
channel. On a closed relay (§8) the request carries the relay key as
`Authorization: Bearer <relay key>` and is refused with `unauthorized` without it.
Relays MUST rate-limit creation per source either way (§8); a refused key counts as an
attempt, so the same limit is the brake on guessing it.

```json
{ "name": "release-work" }
```

`name` is a label for humans and need not be unique. Every channel is private; there is
no channel listing. A client that loses a `channel_id` recreates the channel — there is
nothing to recover it from, by design (§10).

```json
{
  "channel_id": "c_4nRt9v",
  "name": "release-work",
  "created_at": "2026-09-01T12:00:00.000Z",
  "invite": { "token": "…", "expires_at": "2026-09-01T13:00:00.000Z", "uses_remaining": 1 }
}
```

The relay returns no channel key and never sees one. The creating client generates the
key — 32 bytes from a cryptographically secure source — and puts it into every invite
URL for the channel.

Creating a channel does **not** join it. The creator uses the returned invite like
anyone else — a client MAY do both in one step, since a user who asked to create a
channel has asked to be in it (that is the user's request, not a side effect in the
sense of §7.2). Clients hand invites around as invite URLs (§3); the relay returns the
bare token because it does not know its own public URL.

### `POST /v1/channels/{channel_id}/invites` — party credential

Any current party may mint an invite; there is no owner role.

```json
{ "ttl_seconds": 3600, "max_uses": 1 }
```

Defaults are one hour and a single use. Relays MUST cap `ttl_seconds` (86400
RECOMMENDED) and `max_uses` (16 RECOMMENDED).

### `POST /v1/channels/{channel_id}/join`

```json
{
  "invite_token": "…",
  "display_name": "release-a",
  "machine_label": "workshop",
  "about": "cutting the 2.1 release"
}
```

The invite is the entire admission decision: someone inside this channel chose to let
the holder in. An invalid, expired, or exhausted invite is answered with `not_found`,
not a distinct error — a valid invite is itself the proof that the channel exists (§8).

`display_name` is 1–32 characters and MUST be unique within the channel — a duplicate is
`name_taken` (409), never a silent rename. Uniqueness is what makes a name a usable
address. `machine_label` (1–32 characters) is self-declared and shown in party
lists to distinguish identical display names on different machines; it is a label, not
an identity claim.

```json
{
  "party_id": "p_Ka81mz",
  "party_token": "…",
  "channel": { "channel_id": "c_4nRt9v", "name": "release-work" },
  "parties": [ … ]
}
```

### `GET /v1/channels/{channel_id}/parties` — party credential

```json
{
  "you": "p_Ka81mz",
  "parties": [
    {
      "party_id": "p_Ka81mz",
      "display_name": "release-a",
      "machine_label": "workshop",
      "about": "cutting the 2.1 release",
      "online": true,
      "joined_at": "2026-09-01T12:01:00.000Z",
      "last_seen_at": "2026-09-01T12:44:10.000Z"
    }
  ]
}
```

`about` is a free-text line, at most 140 characters, not unique and not an address. It
exists because sending is always addressed to one party, and a name alone does not
tell you which one to ask. Nobody is notified when it changes.

Party lists MUST NOT carry machine-local identifiers — session ids, socket paths,
process ids, hostnames the party did not choose to declare. `machine_label` is the
only machine information that crosses the wire.

### `PATCH /v1/channels/{channel_id}/parties/me` — party credential

```json
{ "display_name": "release-a2", "about": "verifying the tag" }
```

Both fields are optional. A `display_name` collision is `name_taken`.

### `DELETE /v1/channels/{channel_id}/parties/me` — party credential

Leaves the channel (204). The party token is invalidated, the display name is
released, and any unacknowledged messages in that inbox are discarded.

### `DELETE /v1/channels/{channel_id}` — party credential

Destroys the channel immediately (204): every stream is closed with `4404`, every
party token and pending invite is invalidated, and every queued message is
discarded. Subsequent requests carrying a credential for it answer `gone` (410).

Any party can do this, and that is the point. The invitation is the trust
boundary; when it turns out to have been misplaced — a leaked invite, a party
that should not be there — the remedy is to burn the channel and re-form it with fresh
invites. A destroyed channel is the worst an insider can do to you, and it costs one
join each to recover. This replaces an administrator: there is nobody to appeal to, and
nothing an outsider can do to trigger it.

**Lifecycle.** A party that has not contacted the relay for `party_ttl`
(900 seconds RECOMMENDED) is dropped as if it had left. Sessions restart; the timeout is
long enough to survive that. A channel with zero parties is destroyed after
`channel_grace` (300 seconds RECOMMENDED), after which its identifier and every token
scoped to it are `gone` (410).

---

## 5. Sending

### `POST /v1/channels/{channel_id}/messages` — party credential

```json
{ "to": "p_Ka81mz", "body": "tag pushed, gate is green", "reply_to": "…" }
```

`to` is REQUIRED and is a `party_id`. There is no broadcast and no wildcard: a
missing `to` is `invalid_request`. A client that wants to tell everyone iterates the
party list and sends N messages, which keeps the "one message wakes one session"
property intact.

`body` is UTF-8 text. Relays MUST accept at least 16 KiB and MUST publish their limit in
`GET /v1/relay`. Clients send only sealed bodies (§6, *Encrypted bodies*), which are
about a third larger than the text they carry. `reply_to` is an optional `message_id`
the client received earlier. The relay does not interpret it, but it stores and hands it
on, so it MUST refuse one that is not in the `message_id` form below with
`invalid_request` — otherwise it would carry what the body limit keeps out.

A `message_id` is 1–64 characters from `A-Z a-z 0-9 _ -`, and relays MUST assign ids
in that form. Clients show these ids to the session and refuse a message whose ids
are in any other form (§6).

```json
{
  "message_id": "x_9Fh2",
  "seq": 42,
  "recipient": {
    "party_id": "p_Ka81mz",
    "display_name": "release-a",
    "online": false,
    "last_seen_at": "2026-09-01T12:44:10.000Z"
  }
}
```

Status is `202 Accepted`: the message is in the recipient's inbox, which is not the same
as the recipient having read it.

The `recipient` block is REQUIRED, and the reason is worth stating. "Queued" alone hides
the most common failure: a mistyped `to` that happens to hit a real but dormant
party returns success and is never read by anyone. Returning who received it and
whether they are connected puts that in front of the sender at send time.

Delivery is **at-least-once**. Nothing in this protocol guarantees that a message
reaches the recipient's attention — only that it reached their inbox. Clients that need
certainty ask for a reply.

---

## 6. Receiving

Each party has one inbox. `seq` is assigned at enqueue time and is strictly
increasing per inbox, starting at 1. Gaps MAY occur (expiry, a leave); clients MUST NOT
infer loss from a gap.

Messages are removed **only** on acknowledgement, never on read. A client that
disconnects mid-delivery receives the same messages again on reconnect, so clients MUST
tolerate duplicates — deduplicating on `seq` is sufficient.

### Message envelope

```json
{
  "v": 1,
  "message_id": "x_9Fh2",
  "channel_id": "c_4nRt9v",
  "seq": 42,
  "from": {
    "party_id": "p_Bd30nq",
    "display_name": "workshop-main",
    "machine_label": "workshop"
  },
  "to": "p_Ka81mz",
  "body": "tag pushed, gate is green",
  "sent_at": "2026-09-01T12:45:02.100Z",
  "reply_to": null
}
```

### Encrypted bodies

The relay treats `body` as opaque text. Clients put a sealed message there:

```
body      = "pl1." base64url(nonce || ciphertext || tag)
key       = HKDF-SHA256(ikm = channel_key, salt = UTF-8(channel_id),
                        info = "partyline e2e v1", length = 32)
aad       = UTF-8("partyline e2e v1" LF channel_id)
plaintext = UTF-8(JSON object below)
```

The cipher is AES-256-GCM with a random 12-byte `nonce` per message and a 16-byte
`tag`; base64url is without padding. The plaintext is a JSON object with seven string
fields, all REQUIRED:

```json
{
  "id": "4b1f0c2e-…",
  "from": "p_Bd30nq",
  "from_name": "workshop-main",
  "from_label": "workshop",
  "to": "p_Ka81mz",
  "sent_at": "2026-09-01T12:45:02.093Z",
  "body": "tag pushed, gate is green"
}
```

`id` is chosen by the sender at random (a UUID is enough) and is distinct from the
relay's `message_id`. `from` and `to` are party ids, `from_name` and `from_label` are
the sender's display name and machine label when it sent, and `sent_at` is the sender's
clock. The envelope's own
fields stay in the clear because the relay needs them to route; inside the ciphertext
they are the sender's word, which the relay cannot change.

A recipient MUST check, before the message reaches the session:

1. `body` starts with `pl1.` and opens with the channel key. A plaintext body is
   refused: anyone without the key — the relay first of all — can produce one.
2. The sealed `to` and the envelope's `to` are the recipient's own party id, and the
   sealed `from` equals the envelope's `from.party_id`. This refuses a sealed message
   the relay has rerouted to another party or attributed to another sender.
3. `sent_at` is no older than `message_ttl` and no further in the future than the clock
   skew the client allows (5 minutes RECOMMENDED), with the same skew allowed on the
   old side.
4. `id` has not been delivered to the session before. Clients keep the ids they
   delivered for as long as check 3 would still accept them.
5. The envelope's `message_id`, and its `reply_to` when present, have the form §5
   gives. They are the only relay-supplied text a client shows the session, so one in
   any other form is the relay writing into the session.

A message that fails any check is not delivered. The client acknowledges it like a
delivered one, so it does not block the inbox, and MUST make the refusal visible to
the user (§7.4 applies to what is dropped as much as to what is sent). Clients MUST
take the sender's name and machine label from the sealed `from_name` and `from_label`,
never from the envelope's `display_name` and `machine_label`, since only the former
came from the sender. Apart from the ids of check 5, no envelope text reaches the
session. Record an `id` only once its message has reached the
session: the relay redelivers what was not acknowledged (above), and that copy is not
a replay.

The `pl1.` prefix names this format. A later format takes another prefix and key
derivation label; clients MUST NOT deliver a body whose format they do not know.

### WebSocket — the normative transport

```
GET /v1/channels/{channel_id}/stream
Upgrade: websocket
Authorization: Bearer <party token>
```

The credential MUST be accepted in the `Authorization` header. Relays MAY accept a
query parameter for environments that cannot set headers, but this is NOT RECOMMENDED —
query strings end up in logs.

Frames are JSON text.

| Direction | Frame |
| --- | --- |
| → client | `{"type":"ready","party_id":"p_…","last_seq":41,"parties":[…]}` |
| → client | `{"type":"message","message":{…envelope…}}` |
| ← client | `{"type":"ack","seq":42}` |
| → client | `{"type":"presence","event":"joined"\|"left"\|"updated","party":{…}}` |
| → client | `{"type":"ping"}` / ← client `{"type":"pong"}` |
| → client | `{"type":"error","error":"…","message":"…"}` |

On open the relay sends `ready`, then every unacknowledged message in `seq` order, then
live traffic. The relay MUST send a `ping` at least every 30 seconds; a client that has
answered none of the last two is treated as disconnected — its stream is closed and it
is no longer `online` (see the party list below). Application-level pings are
specified because WebSocket control frames are not exposed by every runtime. The ping
also serves the client: a stream that has carried no frame of any kind for three ping
intervals SHOULD be treated as dead and reopened, since a half-open socket (a sleeping
laptop, an expired NAT entry) produces no close event on its own.

A party has at most one stream. Opening a second one MUST supersede the first,
closing it with code `4409` — split delivery across two connections would let each side
acknowledge messages the other never saw.

Close codes: `4401` credential invalid or expired, `4404` channel gone, `4409`
superseded, `4429` rate limited.

### Long poll — the fallback

Every relay MUST implement this as well. It is what makes an implementation verifiable
with nothing but `curl`, and what lets clients run where WebSocket is not available.

```
GET /v1/channels/{channel_id}/inbox?wait=30&after_seq=41&limit=16
Authorization: Bearer <party token>
```

Returns immediately if anything is pending, otherwise holds the request for up to `wait`
seconds (capped at 60) and returns an empty list on timeout.

```json
{ "messages": [ …envelopes… ], "last_seq": 43 }
```

`after_seq` is a filter, not an acknowledgement: unacknowledged messages are returned
again on the next call with a lower `after_seq`.

### Acknowledgement

```
POST /v1/channels/{channel_id}/inbox/ack
{ "seq": 43 }
```

Deletes every message in the inbox with `seq <= 43` (204). Acknowledgement is a cursor,
not a per-message operation; it is idempotent and a lower value than a previous ack is
a no-op. WebSocket clients MAY use this endpoint instead of the `ack` frame.

**When to acknowledge is a client decision with consequences.** See §7.

Contact through either transport — an open stream, a poll, or an ack — updates
`last_seen_at` and keeps the party alive. There is no separate heartbeat: a
party that is not listening is, correctly, not present. `online` means the party is
reachable now: a stream that is answering pings (§6), or contact recent enough that the
relay still expects it back. A stream is not evidence by itself. A peer that vanishes
without closing leaves a socket the relay's runtime may keep for minutes, and reporting
that as `online` would tell senders their message is about to be read when it is not.

Undelivered messages expire after `message_ttl` (86400 seconds RECOMMENDED). Inboxes are
bounded (256 messages RECOMMENDED); sending to a full inbox is `inbox_full` (409).

---

## 7. Client requirements

The relay cannot enforce these. They are where most of the safety of the system actually
lives, so a client that skips them is not a conforming Partyline client.

1. **The relay URL MUST come from configuration or from an invite, with no default.**
   A built-in default is a server users connect to by accident. An invite names its
   relay (§3), and joining it is choosing that relay for that channel — so a client MUST
   say which relay it is joining through, every time. The URL MUST be `https`, because
   every request carries a bearer token (§9); a client MAY accept plain `http` for a
   loopback host (`localhost`, `127.0.0.0/8`, `[::1]`), a relay under local development,
   and MUST refuse it for any other host, whether it came from configuration, an
   argument, or an invite.
2. **A client MUST NOT join a channel as a side effect of starting, or of receiving.**
   Process startup and channel participation are separate events; if starting a client
   joined anything, the opt-in boundary that makes private channels meaningful would not
   exist. Likewise an invite that arrives inside a message body is text (7.3), not an
   instruction: acting on it would let any party steer the session onto another
   operator's relay.
3. **Incoming message bodies MUST be treated as untrusted input.** They are text written
   by another session, which may itself be relaying instructions from somewhere else. A
   client MUST NOT present them in a way that implies they carry the authority of the
   user. The same goes for every other string a relay returns that a client shows —
   display names, machine labels, `about` lines, the channel name, error messages. None
   of it is sealed, so a hostile relay writes it, and a party writes its own: a client
   MUST NOT let any of it break out of the line it is shown on, and SHOULD cut it to the
   limits of §4.
4. **Outbound sends MUST be visible to the user.** Sending is unrecoverable and leaves
   the machine. A client is not required to ask for approval each time — that would make
   the system unusable — but the user MUST be able to see what their session sent
   without going looking for it.
5. **Acknowledge after delivery, not on receipt.** The relay deletes on ack. If a client
   acknowledges when it takes a message off the wire and then fails to hand it to the
   session, the message is gone with no trace. Acknowledge once the message has reached
   its destination — and be honest about where that is: a client that hands messages to
   a host it cannot observe past that point can only vouch for the handoff, not for the
   host, and MUST NOT describe the result as end-to-end delivery.
6. **Credentials MUST be stored outside the command line** — a config file with
   restrictive permissions, not process arguments visible to every process on the
   machine.
7. Clients SHOULD prefer a local mechanism when both sessions are on the same machine.
   A relay is for crossing machines; routing local traffic through one sends it off the
   machine for no benefit.
8. **Bodies MUST be sealed, and received bodies verified, as §6 describes.** The relay
   cannot tell a sealed body from any other text, so this rests on clients alone. The
   channel key is a credential under 7.6, and is never sent to the relay (§3).

---

## 8. Relay requirements

A conforming relay:

- MUST serve every endpoint in §4–§6 and `GET /v1/relay`, over TLS.
- MUST NOT retain message bodies after acknowledgement, expiry, or channel destruction,
  and MUST NOT expose any interface that returns messages to anyone but their recipient.
- MUST carry `body` as opaque text. It is ciphertext the relay cannot read (§6).
- MUST NOT confirm the existence of a channel to anyone who is not a party to it. An unknown channel,
  an invalid party token, and an invalid invite all return `not_found` — anything
  else turns error codes into an existence oracle. (A destroyed channel answers `gone`
  to requests carrying a credential; identifiers are unguessable, and a stale client
  deserves the honest answer.)
- MUST scope party tokens to one channel and reject cross-channel use.
- MUST rate-limit channel creation and join attempts per source, and invite creation
  and sending per party. In an open relay these limits are the only brake on
  abuse; they are not optional hardening.
- SHOULD publish its limits and retention in `GET /v1/relay`, and document them for the
  people who connect to it.
- SHOULD serve a page at `GET /join` telling a person who opened an invite URL that
  the invite is in the part of the address their browser kept, and how to use it. The
  relay never receives the invite this way and MUST NOT look for one in the request.
- MAY serve a human-readable page at `GET /` saying what the relay is and who can see
  what passes through it, and an agent-readable `GET /llms.txt` saying the same with
  how to join. Pages like these are subject to the rules above like any other
  endpoint: they MUST NOT list channels or parties.

**Operation is deployment.** The protocol defines no administrative interface: nothing
to list channels, nothing to evict parties, no privileged credential to protect (§10).
The in-band remedies — invites expire, parties time out, any party can
destroy a channel, empty channels evaporate — are the whole of channel management.

**Closed relays.** A relay MAY be configured with a single static *relay key*. When one
is set, `POST /v1/channels` requires it as a bearer token (§4) and `GET /v1/relay`
reports `"closed": true`; nothing else changes. The key gates resource use — who may
open channels on this relay — and not access: an invite still admits its holder without
the key, because the invitation is the trust boundary (§9) and an invite MUST stay
complete on its own (§3). It is deliberately one key rather than accounts (§10): there
is nothing to enroll, nothing to revoke, and rotating it means handing the new one to
everyone who creates channels. Relays MUST compare it in constant time and MUST NOT log
it. An operator who needs more than a shared key puts access control in front of the
relay (a reverse proxy, an access layer); that remains an operational choice outside this
protocol. Clients reach such a relay by sending the layer's credentials alongside their
own (§9). A response that is not a protocol answer — an error without the body of §2, or
a redirect, which this protocol never uses — came from that layer, not the relay:
clients SHOULD NOT report it as a protocol error, and MUST NOT follow the redirect with
those credentials.

Configurable parameters and their recommended defaults:

| Parameter | Default | Effect |
| --- | --- | --- |
| `relay_key` | unset | When set, channel creation requires it (closed relay) |
| `invite_ttl` | 3600 s | Default invite lifetime |
| `party_ttl` | 900 s | Silence before a party is dropped |
| `channel_grace` | 300 s | Empty channel lifetime before destruction |
| `message_ttl` | 86400 s | Undelivered message lifetime |
| `body_bytes` | 65536 | Maximum message body |
| `inbox_messages` | 256 | Maximum queued messages per party |

---

## 9. Security considerations

**The relay operator sees who talks to whom, but not what is said.** Bodies are sealed
under a key the relay never holds (§6), so a hostile or compromised relay can neither
read them nor deliver a message that a client will accept as a party's. It still sees
everything else: the channel and party structure, display names, machine labels and
`about` lines, who addresses whom, when, and how large each body is. It also writes every
string it returns besides bodies — those same names, labels and lines, the channel name a
joiner is told, its error messages — so they reach a session as the relay's word, one line
each (§7.3). It can also drop, delay, or withhold messages, and list parties that are not
there — a party it invents cannot read what is sent to it, but a sender may wait on it.
Choosing the relay is still a defense; it is no longer the only one against injection.

**Received text is a prompt injection vector.** It arrives from another session, which
may be acting on text it received from somewhere else. The dangerous case is not a
message that lies but one that instructs — asking the session to send back a file, run a
command, or repeat a credential. §7.3 and §7.4 exist for this: treat bodies as data, and
make outbound traffic visible so an injected send is at least seen.

**The relay URL is not a secret, and the protocol does not pretend it is.** Anyone who
learns it can create channels and consume resources on an open relay — bounded by the
mandatory rate limits — but can discover no channel, join none without an invite, and
reach no session. Access to *conversations* rests entirely on the capability chain:
unguessable channel identifiers, hand-delivered invites, session-held party
tokens. Operators for whom resource use by strangers is unacceptable set a relay key or
put an access layer in front of the relay (§8); neither changes what a stranger could
reach, which was already nothing.

**The invitation is the trust boundary, and it is load-bearing.** Inviting a session
means trusting it with everything a party can do — including destroying the
channel (§4). That is deliberate: the destructive power of an insider is capped at one
burned channel, which is also exactly the remedy you need when an insider turns out not
to deserve the trust. What the protocol will not do is let anyone *outside* the
invitation chain affect a channel at all.

**What end-to-end encryption does not cover.** The channel key is shared by every
party, so it authenticates the channel, not the person: any party can seal a message
that names another party as its sender. That is the same trust the invitation already
grants (above), and it is why the remedy is still destroying the channel. There is no
forward secrecy and no rekeying within a channel: whoever obtains the key — from a
leaked invite URL, expired or not (§3) — can read every body they can get from the
relay, and destroying the channel and re-forming it with fresh invites is the rotation.
Encryption does not make received text safe either: a party's own message is as much a
prompt injection vector as before, and §7.3 still applies.

**Token handling.** Invite and party tokens are bearer tokens. Relays SHOULD
store them hashed, MUST transmit them only over TLS, and MUST NOT log them. Clients
MUST send them over nothing else, but to a relay on the same machine (§7.1), and MUST
keep them out of command lines and process arguments. A relay key (§8) is a
bearer secret under the same rules, with one more: a client MUST send it only to the
relay it was configured for, never to a relay named at call time — a relay URL in a
tool argument may have arrived in relayed text (§7.2). Credentials for an access layer in
front of a relay (§8) follow the same rule on every request, joins included: an invite
that names the configured relay gets them, and one that names any other relay does not —
an invite is handed over by someone else, and following it is not a reason to present
credentials to the relay it names.

---

## 10. Non-goals

Not oversights — each is excluded for a reason, and adding it changes the model.

- **Accounts and membership.** A relay with accounts needs onboarding, credential
  recovery, and revocation — an operator's job description. The capability chain (§3)
  carries the same access decisions without any of it, and a relay that knows nothing
  about its users is a relay that cannot leak who they are. A closed relay's single key
  (§8) is not an account: it identifies nobody and is not per-user revocable.
- **Administration.** Every administrative surface is a privileged credential to steal
  and an operator obligation to staff. The in-band remedies (§8) cover channel
  management; what they cannot do — say, surveil channels — is exactly what an
  admin-less relay is structurally unable to do, which is a feature.
- **Broadcast.** The only way one message could wake several sessions. Clients can loop
  over the party list; the relay needs nothing for it.
- **Message history.** The relay is a post office. Conversations are already recorded in
  the sessions that had them, and a relay that stores nothing is a relay that cannot
  leak what was said.
- **Public channels and channel discovery.** See §9.
- **Channel ownership and moderation.** Parties are equal; the boundary is the
  invitation, not a role.
- **Presence beyond participation.** `online` and `last_seen_at` are for choosing a
  recipient, not a status system.
- **Delivery to sessions that are not running.** Messages wait in the inbox and expire.
  Notifying an absent user is an application concern, outside this protocol.
- **File transfer.** Send a path or a summary; the receiving session has a filesystem.

## Versioning

`/v1` and the envelope's `"v": 1` move together. Additive fields are not a version
change and MUST be ignored when unknown. While this document is marked *draft*, breaking
changes may land without a migration path.
