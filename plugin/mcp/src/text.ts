// Text that reaches the session without a seal. Display names, machine labels,
// about lines, the channel name and error messages all come back from the
// relay, so a hostile relay writes them — and a party writes its own. None of
// it may become more than the one line it is shown on (SPEC.md §7.3).

const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]+/gu;

/** Control characters and line or paragraph separators become one space. */
export function oneLine(value: string): string {
  return value.replace(BREAKS, " ");
}

/** oneLine, cut to at most `max` code points; an ellipsis marks the cut. */
export function clip(value: string, max: number): string {
  const flat = oneLine(value);
  const points = Array.from(flat);
  return points.length > max ? `${points.slice(0, max - 1).join("")}…` : flat;
}

/**
 * Every string in a parsed relay answer made one line, before anything reads
 * it. Relay answers over HTTP carry no message bodies, so nothing here has
 * lines of its own to keep.
 */
export function oneLineAll<T>(value: T): T {
  if (typeof value === "string") return oneLine(value) as T;
  if (Array.isArray(value)) return value.map((v: unknown) => oneLineAll(v)) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, oneLineAll(v as unknown)]),
    ) as T;
  }
  return value;
}

/** The protocol's own limits for the fields a client shows (SPEC.md §4). */
export const SHOWN = {
  display_name: 32,
  machine_label: 32,
  about: 140,
  channel_name: 64,
  error: 200,
} as const;
