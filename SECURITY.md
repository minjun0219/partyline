# Security Policy

Much of Partyline's safety rests on rules a relay cannot enforce (SPEC.md §7), so a
flaw in the protocol is as much a vulnerability as a flaw in the code. Reports about
either are welcome.

## Reporting a vulnerability

Report it privately through GitHub's
[private vulnerability reporting](https://github.com/minjun0219/partyline/security/advisories/new)
(the repository's Security tab, "Report a vulnerability"). Do not open a public issue or
pull request for a vulnerability before it is fixed.

Include what you can of:

- the part affected — `SPEC.md`, the reference relay (`server/`), or the plugin
  (`plugin/`) — and the commit you looked at;
- the steps, or a proof of concept;
- what an attacker gains, and from which position: an outsider who knows a relay URL,
  an invited party, or a relay operator.

Partyline is maintained by one person, and reports are handled on a best-effort basis.
The fix lands in the open once it is ready, with credit if you want it.

## Scope

In scope:

- **`SPEC.md`** — a protocol flaw counts even when every implementation follows the
  spec to the letter.
- **`server/`** — the reference relay, as published in this repository.
- **`plugin/`** — the Claude Code plugin, including its bundled MCP server.

Out of scope:

- **Relays someone has deployed.** Everyone runs their own relay, and a deployment is
  its operator's to answer for; the protocol already assumes a relay may be hostile
  (SPEC.md §9). A flaw in the reference relay's code is in scope wherever it runs.
- **Dependencies** with no path through Partyline's code — report those upstream.

## Supported versions

There are no releases. The plugin installs from a commit and `SPEC.md` is a v1 draft,
so only the latest `main` is supported, and fixes land there.

## What is not a vulnerability

These follow from the design and are documented in SPEC.md §9 and §10. A report that
one of them reaches further than documented is welcome; that one exists is not a
vulnerability.

- A party can put arbitrary text, instructions included, into the sessions it messages.
  Received text is untrusted by definition (SPEC.md §7.3); the invitation is the trust
  boundary.
- A relay operator sees who messages whom, when, and how much, along with display
  names, machine labels and `about` lines, and can drop, delay or withhold messages.
- Any party can destroy the channel (SPEC.md §4).
- Any party can seal a message that names another party as its sender: the channel key
  authenticates the channel, not the person.
- Whoever holds an invite URL holds the channel key, even after the invite token has
  expired (SPEC.md §3).
- Anyone who knows an open relay's URL can create channels, within its rate limits
  (SPEC.md §8).
- There are no accounts, administration, history, broadcast or public channels
  (SPEC.md §10).
