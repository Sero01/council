// Minimal Firebase Cloud Messaging HTTP v1 sender for Workers.
// Auth uses a service-account JWT exchanged for a short-lived OAuth token,
// signed with WebCrypto (no external deps). Access tokens are cached per
// service account until just before they expire.
//
// Targets the Firebase Installation ID (message.fid) — the current FCM path
// (registration tokens were deprecated in SDK 25.1).

import { isGoneError } from "./logic";

export interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id: string;
}

export function parseServiceAccount(raw: string | undefined): ServiceAccount | null {
  if (!raw) return null;
  try {
    const sa = JSON.parse(raw) as ServiceAccount;
    if (sa.client_email && sa.private_key && sa.project_id) return sa;
  } catch {
    /* fall through */
  }
  return null;
}

const tokenCache = new Map<string, { token: string; exp: number }>();

async function getAccessToken(sa: ServiceAccount): Promise<string> {
  const cached = tokenCache.get(sa.client_email);
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.exp > now) return cached.token;

  const header = { alg: "RS256", typ: "JWT" };
  const claim = {
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  };
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claim))}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const jwt = `${unsigned}.${b64urlBytes(new Uint8Array(sig))}`;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
  });
  if (!res.ok) throw new Error(`oauth token failed: ${res.status}`);
  const json = (await res.json()) as { access_token: string; expires_in?: number };
  const exp = now + (json.expires_in ?? 3600) - 60;
  tokenCache.set(sa.client_email, { token: json.access_token, exp });
  return json.access_token;
}

/** Send one push to a Firebase Installation ID. "gone" means the FID is dead — remove it. */
export async function sendPush(
  sa: ServiceAccount,
  fid: string,
  data: Record<string, string>,
  collapseKey: string,
): Promise<"ok" | "gone" | "error"> {
  try {
    const accessToken = await getAccessToken(sa);
    const res = await fetch(
      `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            fid,
            // Data-only: android builds the notification + refreshes the widget.
            data,
            android: { priority: "high", collapse_key: collapseKey },
          },
        }),
      },
    );
    if (res.ok) return "ok";
    // Only drop the FID on confirmed-invalid errors; keep it for transient ones.
    let errorStatus: string | undefined;
    const errorCodes: string[] = [];
    try {
      const body = (await res.json()) as any;
      errorStatus = body?.error?.status;
      const details = body?.error?.details;
      if (Array.isArray(details)) {
        for (const d of details) if (typeof d?.errorCode === "string") errorCodes.push(d.errorCode);
      }
    } catch {
      /* no parseable body */
    }
    return isGoneError(res.status, errorStatus, errorCodes) ? "gone" : "error";
  } catch {
    return "error";
  }
}

// --- helpers ----------------------------------------------------------------

function b64url(s: string): string {
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
function b64urlBytes(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return b64url(binary);
}
function pemToDer(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/, "")
    .replace(/-----END [^-]+-----/, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
