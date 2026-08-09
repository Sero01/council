import { describe, expect, it } from "vitest";
import {
  isGoneError,
  normalizeAuthor,
  selectOfflineFids,
  selectOwnFids,
  type Device,
} from "../src/logic";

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

  it("skips the drawer and anyone online, case-insensitively", () => {
    // Parvez is drawing (online) → only Aisha (offline) gets pinged.
    expect(selectOfflineFids(devices, new Set(["parvez"]), "Parvez")).toEqual(["fid-her"]);
    expect(selectOfflineFids(devices, new Set(["aisha"]), "Aisha")).toEqual(["fid-parvez"]);
  });

  it("never pings the drawer even if they've disconnected (absent from live set)", () => {
    // Parvez drew but their session already dropped — still must not notify Parvez.
    expect(selectOfflineFids(devices, new Set(), "Parvez")).toEqual(["fid-her"]);
  });

  it("notifies nobody when everyone is on the board together", () => {
    expect(selectOfflineFids(devices, new Set(["parvez", "aisha"]), "Parvez")).toEqual([]);
  });

  it("notifies the offline peer when no one is connected", () => {
    // Drawer excluded by name; the other person (offline) still gets pinged.
    expect(selectOfflineFids(devices, new Set(), "Aisha")).toEqual(["fid-parvez"]);
  });

  it("dedupes by fid so one person's two widgets get one push", () => {
    const two: Device[] = [
      { installationId: "a", fid: "fid-her", author: "Aisha" },
      { installationId: "b", fid: "fid-her", author: "Aisha" },
    ];
    expect(selectOfflineFids(two, new Set(["parvez"]), "Parvez")).toEqual(["fid-her"]);
  });

  it("skips empty fids", () => {
    const withEmpty: Device[] = [{ installationId: "x", fid: "", author: "Aisha" }];
    expect(selectOfflineFids(withEmpty, new Set(), "Parvez")).toEqual([]);
  });
});

describe("selectOwnFids", () => {
  const devices: Device[] = [
    { installationId: "i1", fid: "fid-parvez", author: "Parvez" },
    { installationId: "i2", fid: "fid-her", author: "Aisha" },
    { installationId: "i3", fid: "fid-parvez-2", author: "parvez" },
  ];

  it("returns only the given person's devices, case-insensitively", () => {
    expect(selectOwnFids(devices, "PARVEZ")).toEqual(["fid-parvez", "fid-parvez-2"]);
    expect(selectOwnFids(devices, "Aisha")).toEqual(["fid-her"]);
  });

  it("returns nothing for an empty author", () => {
    expect(selectOwnFids(devices, "")).toEqual([]);
    expect(selectOwnFids(devices, "   ")).toEqual([]);
  });

  it("dedupes by fid", () => {
    const dupes: Device[] = [
      { installationId: "a", fid: "fid-parvez", author: "Parvez" },
      { installationId: "b", fid: "fid-parvez", author: "Parvez" },
    ];
    expect(selectOwnFids(dupes, "Parvez")).toEqual(["fid-parvez"]);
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
