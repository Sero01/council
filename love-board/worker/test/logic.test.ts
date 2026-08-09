import { describe, expect, it } from "vitest";
import { isGoneError, normalizeAuthor, selectOfflineFids, type Device } from "../src/logic";

describe("normalizeAuthor", () => {
  it("trims and lowercases", () => {
    expect(normalizeAuthor("  Parvez ")).toBe("parvez");
    expect(normalizeAuthor(null)).toBe("");
    expect(normalizeAuthor(undefined)).toBe("");
  });
});

describe("selectOfflineFids", () => {
  const devices: Device[] = [
    { installationId: "i1", fid: "fid-parvez", author: "Parvez" },
    { installationId: "i2", fid: "fid-her", author: "Aisha" },
  ];

  it("skips people who are currently online, case-insensitively", () => {
    // Parvez is drawing (online) → only Aisha (offline) gets pinged.
    expect(selectOfflineFids(devices, new Set(["parvez"]))).toEqual(["fid-her"]);
    expect(selectOfflineFids(devices, new Set(["aisha"]))).toEqual(["fid-parvez"]);
  });

  it("notifies nobody when everyone is on the board together", () => {
    expect(selectOfflineFids(devices, new Set(["parvez", "aisha"]))).toEqual([]);
  });

  it("notifies everyone offline when no one is connected", () => {
    expect(selectOfflineFids(devices, new Set())).toEqual(["fid-parvez", "fid-her"]);
  });

  it("dedupes by fid so one person's two widgets get one push", () => {
    const two: Device[] = [
      { installationId: "a", fid: "fid-her", author: "Aisha" },
      { installationId: "b", fid: "fid-her", author: "Aisha" },
    ];
    expect(selectOfflineFids(two, new Set(["parvez"]))).toEqual(["fid-her"]);
  });

  it("skips empty fids", () => {
    const withEmpty: Device[] = [{ installationId: "x", fid: "", author: "Aisha" }];
    expect(selectOfflineFids(withEmpty, new Set())).toEqual([]);
  });
});

describe("isGoneError", () => {
  it("removes on confirmed-invalid FID errors", () => {
    expect(isGoneError(404, "NOT_FOUND", ["UNREGISTERED"])).toBe(true);
    expect(isGoneError(403, "PERMISSION_DENIED", ["SENDER_ID_MISMATCH"])).toBe(true);
    expect(isGoneError(404, "NOT_FOUND", [])).toBe(true);
  });

  it("keeps the FID on transient or ambiguous errors", () => {
    expect(isGoneError(503, "UNAVAILABLE", [])).toBe(false);
    expect(isGoneError(500, "INTERNAL", [])).toBe(false);
    expect(isGoneError(429, "RESOURCE_EXHAUSTED", [])).toBe(false);
    expect(isGoneError(400, "INVALID_ARGUMENT", ["INVALID_ARGUMENT"])).toBe(false);
  });
});
