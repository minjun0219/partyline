// HTTP client for a Partyline relay. Every call takes the relay origin from
// configuration — there is no default and no fallback (SPEC.md §7.1).

import { clip, oneLineAll, SHOWN } from "./text.ts";
import type { ErrorBody, PartyView, RecipientView } from "./types.ts";

export class RelayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type HeaderSource = (relayUrl: string) => Record<string, string>;
let accessHeaders: HeaderSource = () => ({});

/**
 * Where access-layer headers (SPEC.md §8) come from — set once at startup,
 * consulted per request so the HTTP calls and the stream agree. The source
 * decides which relay gets them (config.ts headersFor).
 */
export function useAccessHeaders(source: HeaderSource): void {
  accessHeaders = source;
}

export function accessHeadersFor(relayUrl: string): Record<string, string> {
  return accessHeaders(relayUrl);
}

async function request<T>(relayUrl: string, path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${relayUrl}${path}`, {
      ...init,
      headers: { ...accessHeadersFor(relayUrl), ...(init.headers as Record<string, string>) },
      // The protocol never redirects. Following one would carry access-layer
      // headers to wherever it points — fetch strips only Authorization.
      redirect: "manual",
    });
  } catch (err) {
    if (err instanceof Error && err.name === "TimeoutError") {
      throw new RelayError(0, "timeout", `${relayUrl} did not answer in time`);
    }
    throw err;
  }
  if (res.status === 204) return undefined as T;
  // Everything the relay says reaches the session one line at a time (text.ts).
  const parsed = oneLineAll((await res.json().catch(() => null)) as (ErrorBody & T) | null);
  // Every relay answer is JSON and every error carries the body of SPEC.md §2;
  // anything else came from something in front of the relay — an access
  // layer's refusal, or a redirect to its login page.
  if (!parsed || (!res.ok && typeof parsed.error !== "string")) {
    const refused = res.status === 401 || res.status === 403 || res.status < 400;
    throw new RelayError(
      res.status,
      "not_relay",
      `${res.status} that is not a Partyline answer — something in front of the relay responded` +
        (refused
          ? ', likely an access layer. If its operator gave you credentials, set "relay_headers" next to "relay_url" in config.'
          : "."),
    );
  }
  if (!res.ok) {
    throw new RelayError(
      res.status,
      clip(parsed.error ?? "unknown", 32),
      clip(parsed.message ?? res.statusText, SHOWN.error),
    );
  }
  return parsed;
}

/**
 * Leave and destroy are answered before the session gets its tool result back,
 * and a stalled relay would otherwise hold that call for minutes (the fetch
 * default). Failing fast leaves the seat in place for a retry.
 */
const TEARDOWN_TIMEOUT_MS = 15_000;

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

// ---- channels -------------------------------------------------------------

export interface InviteInfo {
  token: string;
  expires_at: string;
  uses_remaining: number;
}

export async function createChannel(
  relayUrl: string,
  name: string,
  relayKey: string | null = null,
): Promise<{ channel_id: string; name: string; invite: InviteInfo }> {
  // Unauthenticated by design — the capability chain starts at the invite.
  // A closed relay (SPEC.md §8) wants its key here, and only here.
  return request(relayUrl, "/v1/channels", {
    method: "POST",
    headers: relayKey ? bearer(relayKey) : { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export async function joinChannel(
  relayUrl: string,
  channelId: string,
  inviteToken: string,
  displayName: string,
  machineLabel: string,
  about?: string,
): Promise<{
  party_id: string;
  party_token: string;
  channel: { channel_id: string; name: string };
  parties: PartyView[];
}> {
  return request(relayUrl, `/v1/channels/${channelId}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      invite_token: inviteToken,
      display_name: displayName,
      machine_label: machineLabel,
      about,
    }),
  });
}

export async function mintInvite(
  relayUrl: string,
  channelId: string,
  partyToken: string,
  ttlSeconds?: number,
  maxUses?: number,
): Promise<{ invite: InviteInfo }> {
  return request(relayUrl, `/v1/channels/${channelId}/invites`, {
    method: "POST",
    headers: bearer(partyToken),
    body: JSON.stringify({ ttl_seconds: ttlSeconds, max_uses: maxUses }),
  });
}

export async function listParties(
  relayUrl: string,
  channelId: string,
  partyToken: string,
): Promise<{ you: string; parties: PartyView[] }> {
  return request(relayUrl, `/v1/channels/${channelId}/parties`, {
    headers: bearer(partyToken),
  });
}

export async function updateMe(
  relayUrl: string,
  channelId: string,
  partyToken: string,
  patch: { display_name?: string; about?: string },
): Promise<{ party: PartyView }> {
  return request(relayUrl, `/v1/channels/${channelId}/parties/me`, {
    method: "PATCH",
    headers: bearer(partyToken),
    body: JSON.stringify(patch),
  });
}

export async function leaveChannel(
  relayUrl: string,
  channelId: string,
  partyToken: string,
): Promise<void> {
  await request(relayUrl, `/v1/channels/${channelId}/parties/me`, {
    method: "DELETE",
    signal: AbortSignal.timeout(TEARDOWN_TIMEOUT_MS),
    headers: bearer(partyToken),
  });
}

export async function sendMessage(
  relayUrl: string,
  channelId: string,
  partyToken: string,
  to: string,
  body: string,
  replyTo?: string,
): Promise<{ message_id: string; seq: number; recipient: RecipientView }> {
  return request(relayUrl, `/v1/channels/${channelId}/messages`, {
    method: "POST",
    headers: bearer(partyToken),
    body: JSON.stringify({ to, body, reply_to: replyTo }),
  });
}

/** SPEC.md §4: any party may destroy the channel — the remedy for a
 * leaked invite or misplaced trust. Irreversible. */
export async function destroyChannel(
  relayUrl: string,
  channelId: string,
  partyToken: string,
): Promise<void> {
  await request(relayUrl, `/v1/channels/${channelId}`, {
    method: "DELETE",
    signal: AbortSignal.timeout(TEARDOWN_TIMEOUT_MS),
    headers: bearer(partyToken),
  });
}

/**
 * The relay's own answer that a credential leads nowhere (SPEC.md §2):
 * `not_found` — unknown or invalid, which also hides whether the channel
 * exists — or `gone` — the channel was destroyed. Judged by the error code,
 * not the status: a 404 from something in front of the relay (`not_relay`)
 * says nothing about the seat or the invite.
 */
export function deadCredential(err: unknown): "not_found" | "gone" | null {
  if (!(err instanceof RelayError)) return null;
  return err.code === "not_found" || err.code === "gone" ? err.code : null;
}

export async function ackInbox(
  relayUrl: string,
  channelId: string,
  partyToken: string,
  seq: number,
): Promise<void> {
  await request(relayUrl, `/v1/channels/${channelId}/inbox/ack`, {
    method: "POST",
    headers: bearer(partyToken),
    body: JSON.stringify({ seq }),
  });
}
