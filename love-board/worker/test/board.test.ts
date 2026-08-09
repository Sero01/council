import { env, fetchMock, runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SECRET = "correct-horse-battery";

function url(board: string, path: string): string {
  return `https://love.test/api/boards/${board}/${path}`;
}
function stub(board: string) {
  return env.BOARD.get(env.BOARD.idFromName(board));
}
function putDevice(board: string, id: string, fid: string, author: string, secret = SECRET) {
  return SELF.fetch(url(board, `devices/${id}`), {
    method: "PUT",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fid, author }),
  });
}
async function setPending(board: string, author: string) {
  await runInDurableObject(stub(board), async (_i: any, state: any) => {
    state.storage.sql.exec("INSERT OR REPLACE INTO meta(k,v) VALUES('pending','1')");
    state.storage.sql.exec("INSERT OR REPLACE INTO meta(k,v) VALUES('pending_author',?)", author);
  });
}
async function notify(board: string) {
  await runInDurableObject(stub(board), async (i: any) => {
    await i.notifyPeers();
  });
}
// Simulate people being on the board (live WebSocket sessions) without a real socket.
async function setOnline(board: string, ...authors: string[]) {
  await runInDurableObject(stub(board), async (i: any) => {
    for (const author of authors) i.sessions.set({}, { author, authed: true });
  });
}
async function refreshOwn(board: string, author: string) {
  await runInDurableObject(stub(board), async (i: any) => {
    await i.refreshOwnDevices(author);
  });
}
async function devices(board: string): Promise<Array<{ id: string; fid: string }>> {
  return runInDurableObject(stub(board), async (_i: any, state: any) =>
    state.storage.sql
      .exec("SELECT installation_id AS id, fid FROM devices ORDER BY installation_id")
      .toArray(),
  );
}
async function meta(board: string, key: string): Promise<string | null> {
  return runInDurableObject(stub(board), async (_i: any, state: any) => {
    const rows = state.storage.sql.exec("SELECT v FROM meta WHERE k=?", key).toArray();
    return rows.length ? (rows[0].v as string) : null;
  });
}

describe("device registration auth", () => {
  it("rejects a device write without a bearer secret", async () => {
    const res = await SELF.fetch(url("board-auth", "devices/i1"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fid: "f", author: "A" }),
    });
    expect(res.status).toBe(401);
  });

  it("rejects a mismatched secret once the board is claimed", async () => {
    expect((await putDevice("board-auth2", "i1", "f", "A")).status).toBe(204); // TOFU claims it
    expect((await putDevice("board-auth2", "i2", "g", "B", "wrong")).status).toBe(401);
  });

  it("rejects malformed bodies", async () => {
    const res = await SELF.fetch(url("board-auth3", "devices/i1"), {
      method: "PUT",
      headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
      body: "not json",
    });
    expect(res.status).toBe(400);
  });
});

describe("device registration state", () => {
  it("replaces the FID for the same installation instead of duplicating", async () => {
    await putDevice("board-rep", "i1", "fidA", "Aisha");
    await putDevice("board-rep", "i1", "fidA2", "Aisha"); // same installation, rotated FID
    expect(await devices("board-rep")).toEqual([{ id: "i1", fid: "fidA2" }]);
  });

  it("removes an installation on DELETE", async () => {
    await putDevice("board-del", "i1", "fidA", "Aisha");
    await putDevice("board-del", "i2", "fidP", "Parvez");
    const res = await SELF.fetch(url("board-del", "devices/i1"), {
      method: "DELETE",
      headers: { Authorization: `Bearer ${SECRET}` },
    });
    expect(res.status).toBe(204);
    expect(await devices("board-del")).toEqual([{ id: "i2", fid: "fidP" }]);
  });
});

describe("peer push", () => {
  const fcmBodies: any[] = [];

  beforeAll(() => {
    fetchMock.activate();
    fetchMock.disableNetConnect();
    // OAuth token exchange (cached after first call).
    fetchMock
      .get("https://oauth2.googleapis.com")
      .intercept({ path: "/token", method: "POST" })
      .reply(200, { access_token: "test-token", expires_in: 3600 })
      .persist();
  });
  afterAll(() => fetchMock.deactivate());

  function interceptFcm(status: number, data: unknown) {
    fetchMock
      .get("https://fcm.googleapis.com")
      .intercept({ path: "/v1/projects/love-test/messages:send", method: "POST" })
      .reply((opts: any) => {
        fcmBodies.push(JSON.parse(opts.body as string));
        return { statusCode: status, data };
      });
  }

  it("notifies only the offline peer, exactly once, and consumes the pending flag", async () => {
    fcmBodies.length = 0;
    await putDevice("board-push", "i-parvez", "fidP", "Parvez");
    await putDevice("board-push", "i-aisha", "fidA", "Aisha");
    await setOnline("board-push", "Parvez"); // Parvez is on the board (drawing)
    await setPending("board-push", "Parvez");
    interceptFcm(200, {}); // matches exactly one send

    await notify("board-push");

    // One push, to Aisha (offline) only — Parvez is online so is skipped.
    expect(fcmBodies).toHaveLength(1);
    expect(fcmBodies[0].message.fid).toBe("fidA");
    expect(fcmBodies[0].message.data).toMatchObject({ type: "doodle", author: "Parvez" });
    expect(await meta("board-push", "pending")).toBe("0");

    // A mirrored second upload must NOT send again (pending already consumed).
    await notify("board-push");
    expect(fcmBodies).toHaveLength(1);
  });

  it("notifies nobody when both people are on the board together", async () => {
    fcmBodies.length = 0;
    await putDevice("board-both", "i-parvez", "fidP", "Parvez");
    await putDevice("board-both", "i-aisha", "fidA", "Aisha");
    await setOnline("board-both", "Parvez", "Aisha");
    await setPending("board-both", "Parvez");

    // No FCM interceptor: if a push were attempted, disableNetConnect would throw.
    await notify("board-both");
    expect(fcmBodies).toHaveLength(0);
    expect(await meta("board-both", "pending")).toBe("0");
  });

  it("silently refreshes only the leaver's own widget on exit", async () => {
    fcmBodies.length = 0;
    await putDevice("board-exit", "i-parvez", "fidP", "Parvez");
    await putDevice("board-exit", "i-aisha", "fidA", "Aisha");
    interceptFcm(200, {});

    await refreshOwn("board-exit", "Aisha"); // Aisha is leaving

    expect(fcmBodies).toHaveLength(1);
    expect(fcmBodies[0].message.fid).toBe("fidA"); // her device only, not Parvez's
    expect(fcmBodies[0].message.data).toMatchObject({ type: "refresh" }); // silent, no notify text
  });

  it("rate-limits self-refresh per author, so one person's exit can't suppress another's", async () => {
    fcmBodies.length = 0;
    await putDevice("board-cool", "i-parvez", "fidP", "Parvez");
    await putDevice("board-cool", "i-aisha", "fidA", "Aisha");
    interceptFcm(200, {});
    interceptFcm(200, {}); // two independent sends allowed

    await refreshOwn("board-cool", "Parvez"); // Aru exits
    await refreshOwn("board-cool", "Aisha"); // Ashu exits moments later — must still send

    expect(fcmBodies.map((b) => b.message.fid).sort()).toEqual(["fidA", "fidP"]);
  });

  it("suppresses a repeat self-refresh for the same author within the cooldown", async () => {
    fcmBodies.length = 0;
    await putDevice("board-cool2", "i-parvez", "fidP", "Parvez");
    interceptFcm(200, {}); // only one interceptor: a second send would throw (no match)

    await refreshOwn("board-cool2", "Parvez");
    await refreshOwn("board-cool2", "Parvez"); // within cooldown → suppressed

    expect(fcmBodies).toHaveLength(1);
  });

  it("removes a FID that FCM reports as UNREGISTERED", async () => {
    fcmBodies.length = 0;
    await putDevice("board-gone", "i-parvez", "fidP", "Parvez");
    await putDevice("board-gone", "i-aisha", "fidGone", "Aisha");
    await setOnline("board-gone", "Parvez"); // only Aisha is offline
    await setPending("board-gone", "Parvez");
    interceptFcm(404, { error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } });

    await notify("board-gone");

    expect(fcmBodies).toHaveLength(1);
    expect(await devices("board-gone")).toEqual([{ id: "i-parvez", fid: "fidP" }]);
  });
});
