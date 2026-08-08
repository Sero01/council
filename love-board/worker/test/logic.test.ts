import { describe, expect, it } from "vitest";
import { isGoneError, normalizeAuthor, selectPeerFids, type Device } from "../src/logic";

describe("normalizeAuthor", () => {
  it("trims and lowercases", () => {
    expect(normalizeAuthor("  Parvez ")).toBe("parvez");
    expect(normalizeAuthor(null)).toBe("");
    expect(normalizeAuthor(undefined)).toBe("");
  });
});

describe("selectPeerFids", () => {
  const devices: Device[] = [
    { installationId: "i1", fid: "fid-parvez", author: "Parvez" },
    { installationId: "i2", fid: "fid-her", author: "Aisha" },
  ];

  it("excludes the drawer, case-insensitively", () => {
    expect(selectPeerFids(devices, "parvez")).toEqual(["fid-her"]);
    expect(selectPeerFids(devices, "AISHA")).toEqual(["fid-parvez"]);
  });

  it("notifies everyone when the drawer has no registered device", () => {
    expect(selectPeerFids(devices, "someone-else")).toEqual(["fid-parvez", "fid-her"]);
  });

  it("dedupes by fid so one person with two widgets gets one push", () => {
    const two: Device[] = [
      { installationId: "a", fid: "fid-her", author: "Aisha" },
      { installationId: "b", fid: "fid-her", author: "Aisha" },
    ];
    expect(selectPeerFids(two, "Parvez")).toEqual(["fid-her"]);
  });

  it("skips empty fids", () => {
    const withEmpty: Device[] = [{ installationId: "x", fid: "", author: "Aisha" }];
    expect(selectPeerFids(withEmpty, "Parvez")).toEqual([]);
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
