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
 * FIDs to notify for a change made by `drawerAuthor`: everyone except the
 * drawer (case-insensitive), deduped by fid so a person with two widgets
 * only gets one push.
 */
export function selectPeerFids(devices: Device[], drawerAuthor: string): string[] {
  const drawer = normalizeAuthor(drawerAuthor);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const d of devices) {
    if (!d.fid) continue;
    if (normalizeAuthor(d.author) === drawer) continue;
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
