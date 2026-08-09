// Pure, unit-testable logic for push targeting and token cleanup.
// Kept free of Worker/DO APIs so it can be tested in a plain node environment.

export interface Device {
  installationId: string;
  fid: string;
  author: string;
}

/** Compare display names forgivingly: trimmed + case-insensitive. */
export function normalizeAuthor(author: string | null | undefined): string {
  return (author ?? "").trim().toLowerCase();
}

/**
 * FIDs to notify after a change by `drawerAuthor`: only people who are NOT the
 * drawer and NOT currently on the board (no live WebSocket session). Excluding
 * the drawer by name too means "only the other person" holds even if the drawer
 * just disconnected (race) or drew from another device with a differently named
 * registration. Deduped by fid so one person's two widgets get one push.
 *
 * `onlineAuthors` holds normalized display names of connected sessions.
 */
export function selectOfflineFids(
  devices: Device[],
  onlineAuthors: Set<string>,
  drawerAuthor: string,
): string[] {
  const drawer = normalizeAuthor(drawerAuthor);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const d of devices) {
    if (!d.fid) continue;
    const author = normalizeAuthor(d.author);
    if (author === drawer) continue; // never the drawer
    if (onlineAuthors.has(author)) continue; // already on the board → skip
    if (seen.has(d.fid)) continue;
    seen.add(d.fid);
    out.push(d.fid);
  }
  return out;
}

/**
 * FIDs belonging to one specific person (their own devices), deduped. Used for
 * the silent "refresh" push that updates the leaver's own widget on exit.
 */
export function selectOwnFids(devices: Device[], author: string): string[] {
  const owner = normalizeAuthor(author);
  if (!owner) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const d of devices) {
    if (!d.fid) continue;
    if (normalizeAuthor(d.author) !== owner) continue;
    if (seen.has(d.fid)) continue;
    seen.add(d.fid);
    out.push(d.fid);
  }
  return out;
}

/**
 * Whether an FCM send error means the FID is permanently invalid and should be
 * removed. Only confirmed cases — transient/quota/auth errors keep the FID.
 */
export function isGoneError(httpStatus: number, errorStatus?: string, errorCodes: string[] = []): boolean {
  if (errorCodes.includes("UNREGISTERED")) return true;
  if (errorCodes.includes("SENDER_ID_MISMATCH")) return true;
  if (errorCodes.includes("INVALID_ARGUMENT") && httpStatus === 400) return false; // could be a payload bug, not a dead FID
  if (httpStatus === 404 && errorStatus === "NOT_FOUND") return true;
  return false;
}
