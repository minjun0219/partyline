// Configuration and seat persistence. Two rules from SPEC.md §7 are enforced
// here rather than documented elsewhere: the relay URL has NO default (a
// default is a server you connect to by accident), and credentials live in
// files with restrictive permissions, never on command lines.

import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";

export interface PartylineConfig {
  /**
   * Relay used to create channels, e.g. https://relay.example.com — null
   * means unconfigured. Joining needs no configuration: an invite names its
   * relay (SPEC.md §3).
   */
  relay_url: string | null;
  /**
   * Key of a closed relay (SPEC.md §8), needed only to create channels.
   * Paired with relay_url above and sent nowhere else (SPEC.md §9).
   */
  relay_key: string | null;
  /**
   * Headers for an access layer the operator put in front of relay_url
   * (SPEC.md §8), e.g. an access proxy's service token. Sent on every
   * request to that relay and to no other (SPEC.md §9); null means none.
   */
  relay_headers: Record<string, string> | null;
  /** Self-declared, shown in party lists (SPEC.md §4). */
  machine_label: string;
}

/**
 * A seat is this machine's standing in one channel. Persisted so that a
 * restarted session can resume the same party (the relay keeps the
 * party alive for party_ttl) instead of needing a fresh invite.
 * Resuming still requires an explicit partyline_join call — persistence does
 * not create auto-join (SPEC.md §7.2).
 */
export interface Seat {
  /** The relay this seat lives on — from the invite that created it (SPEC.md §3). */
  relay_url: string;
  channel_id: string;
  channel_name: string;
  party_id: string;
  party_token: string;
  display_name: string;
  /** Highest seq already injected into a session — the dedupe cursor. */
  last_injected_seq: number;
  /** The channel's end-to-end key, from the invite (SPEC.md §3). Never sent to the relay. */
  channel_key: string;
  /** Ids of sealed messages already injected → epoch ms they may be forgotten (replay guard). */
  seen_ids: Record<string, number>;
}

export function configDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.PARTYLINE_CONFIG_DIR?.trim();
  if (override) return override;
  return join(homedir(), ".config", "partyline");
}

function configFile(env: NodeJS.ProcessEnv): string {
  return join(configDir(env), "config.json");
}

function seatsFile(env: NodeJS.ProcessEnv): string {
  return join(configDir(env), "seats.json");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): PartylineConfig {
  let raw: Partial<PartylineConfig> = {};
  try {
    raw = JSON.parse(readFileSync(configFile(env), "utf8")) as Partial<PartylineConfig>;
  } catch {
    // missing or unreadable — unconfigured
  }
  const fromEnv = env.PARTYLINE_RELAY_URL?.trim();
  const fromFile = typeof raw.relay_url === "string" ? raw.relay_url : null;
  const keyFromEnv = env.PARTYLINE_RELAY_KEY?.trim();
  const keyFromFile = typeof raw.relay_key === "string" ? raw.relay_key.trim() : "";
  // The file's key and headers belong to the file's relay. When the
  // environment points at a different relay, they must not follow (SPEC.md §9);
  // when it names the same one, they still apply.
  const fileRelay = !fromEnv || (fromFile !== null && sameRelay(fromEnv, fromFile));
  return {
    relay_url: fromEnv || fromFile,
    relay_key: keyFromEnv || (fileRelay ? keyFromFile || null : null),
    relay_headers: fileRelay ? parseRelayHeaders(raw.relay_headers) : null,
    machine_label:
      typeof raw.machine_label === "string" && raw.machine_label.trim() !== ""
        ? raw.machine_label
        : hostname(),
  };
}

// Headers the protocol itself sets, or that belong to the transport. An access
// layer has no business in these, and letting config override them would let
// a config file replace the party credential.
const RESERVED_HEADER =
  /^(authorization|content-type|content-length|host|connection|upgrade|sec-websocket-.*)$/i;

// RFC 9110 field name and value. An invalid one would make fetch throw an
// error that quotes the value — a credential printed into the session.
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;

function parseRelayHeaders(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (typeof value !== "string" || RESERVED_HEADER.test(name) || !HEADER_NAME.test(name))
      continue;
    const trimmed = value.trim();
    if (HEADER_VALUE.test(trimmed)) headers[name] = trimmed;
  }
  return Object.keys(headers).length > 0 ? headers : null;
}

/**
 * SPEC.md §7.1: a relay is reached over https, because every request carries
 * a bearer token. Plain http is accepted only for this machine — a relay under
 * local development — where nothing crosses the network.
 */
export function secureRelay(relayUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(relayUrl);
  } catch {
    return false;
  }
  if (url.protocol === "https:") return true;
  if (url.protocol !== "http:") return false;
  const host = url.hostname;
  return host === "localhost" || host === "[::1]" || /^127(\.\d{1,3}){3}$/.test(host);
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Whether two relay URLs name the same relay — the one comparison every
 * credential-scoping rule uses (SPEC.md §9). Exact but for trailing slashes,
 * so a mismatch in spelling withholds credentials rather than leaking them.
 */
function sameRelay(a: string, b: string): boolean {
  return trimSlash(a) === trimSlash(b);
}

/**
 * The access-layer headers for a request to relayUrl — the configured ones
 * when relayUrl is the configured relay, none otherwise. An invite or a tool
 * argument can name any relay, and headers sent there are credentials leaked
 * (SPEC.md §9).
 */
export function headersFor(config: PartylineConfig, relayUrl: string): Record<string, string> {
  if (!config.relay_headers || !config.relay_url) return {};
  return sameRelay(relayUrl, config.relay_url) ? config.relay_headers : {};
}

/**
 * The relay to create a channel on: the explicit argument, else config, never
 * a default (null = unconfigured). The relay key travels only to the
 * configured relay — a URL given at call time may have arrived in relayed
 * text, and a key sent there is a key leaked (SPEC.md §9).
 */
export function relayForCreate(
  config: PartylineConfig,
  explicit: string | undefined,
): { url: string; key: string | null } | null {
  const url = explicit?.trim() || config.relay_url;
  if (!url) return null;
  const configured = config.relay_url !== null && sameRelay(url, config.relay_url);
  return { url: trimSlash(url), key: configured ? config.relay_key : null };
}

function writeRestricted(path: string, value: unknown, env: NodeJS.ProcessEnv): void {
  // Tokens live here (SPEC.md §7.6). The modes apply from creation on, so the
  // file is never readable by others, not even between write and chmod; the
  // chmod covers a file that already existed with a wider mode.
  mkdirSync(configDir(env), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

export function saveConfig(config: PartylineConfig, env: NodeJS.ProcessEnv = process.env): void {
  writeRestricted(configFile(env), config, env);
}

/** The file as written — entries this version does not understand included. */
function readRawSeats(env: NodeJS.ProcessEnv): Record<string, Partial<Seat>> {
  try {
    const raw = JSON.parse(readFileSync(seatsFile(env), "utf8")) as unknown;
    if (raw && typeof raw === "object") return raw as Record<string, Partial<Seat>>;
  } catch {
    // none yet
  }
  return {};
}

/**
 * The seats this version can resume. A read-side view: what it leaves out
 * stays in the file (saveSeat/dropSeat merge into the raw file, never write
 * this view back), so a stricter reader is not a destructive migration.
 */
export function loadSeats(env: NodeJS.ProcessEnv = process.env): Record<string, Seat> {
  // Seats written before invites carried a relay have no relay_url. Back
  // then config held the only relay there was, so filling it in from config
  // is a fact about that seat, not a default. Without config the seat cannot
  // be resumed and is left out of the view — not out of the file.
  // Seats written before channels were encrypted have no channel_key, and
  // nothing can supply one: they are left out the same way.
  const legacyRelay = loadConfig(env).relay_url;
  const seats: Record<string, Seat> = {};
  for (const [id, raw] of Object.entries(readRawSeats(env))) {
    if (typeof raw.channel_key !== "string") continue;
    const seat = { ...(raw as Seat), seen_ids: raw.seen_ids ?? {} };
    if (typeof seat.relay_url === "string") seats[id] = seat;
    else if (legacyRelay) seats[id] = { ...seat, relay_url: legacyRelay };
  }
  return seats;
}

export function saveSeat(seat: Seat, env: NodeJS.ProcessEnv = process.env): void {
  const seats = readRawSeats(env);
  seats[seat.channel_id] = seat;
  writeRestricted(seatsFile(env), seats, env);
}

export function dropSeat(channelId: string, env: NodeJS.ProcessEnv = process.env): void {
  const seats = readRawSeats(env);
  delete seats[channelId];
  writeRestricted(seatsFile(env), seats, env);
}
