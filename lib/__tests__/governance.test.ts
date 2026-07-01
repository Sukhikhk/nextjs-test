import { describe, it, expect, beforeEach } from "vitest";
import {
  evaluateSampleSize,
  SAMPLE_SIZE_THRESHOLDS,
  ipInCidr,
  isInternalIdentity,
  filterInternalTraffic,
  markIdentityInternal,
  addInternalTrafficEntries,
  recordIdentitySignal,
  getStore,
  type AnalyticsRecord,
} from "../store";

// The store is a singleton on globalThis; reset the pieces we mutate so tests
// are independent regardless of order.
beforeEach(() => {
  const store = getStore();
  store.identity.nodes.clear();
  store.identity.merges.length = 0;
  store.internalTraffic.userIds.clear();
  store.internalTraffic.fingerprints.clear();
  store.internalTraffic.ipCidrs.length = 0;
  store.internalTraffic.version = 1;
});

describe("sample-size thresholds", () => {
  it("uses the agreed default minimums", () => {
    expect(SAMPLE_SIZE_THRESHOLDS.minimums.funnel).toBe(50);
    expect(SAMPLE_SIZE_THRESHOLDS.minimums.retention).toBe(100);
    expect(SAMPLE_SIZE_THRESHOLDS.minimums.abTest).toBe(200);
  });

  it("flags below-threshold funnel samples", () => {
    const e = evaluateSampleSize("funnel", 49);
    expect(e.belowThreshold).toBe(true);
    expect(e.minimum).toBe(50);
    expect(e.message).toMatch(/unreliable/i);
  });

  it("passes samples that meet the threshold", () => {
    expect(evaluateSampleSize("funnel", 50).belowThreshold).toBe(false);
    expect(evaluateSampleSize("retention", 100).belowThreshold).toBe(false);
    expect(evaluateSampleSize("abTest", 200).belowThreshold).toBe(false);
  });

  it("respects a custom versioned threshold set", () => {
    const tightened = {
      version: 2,
      minimums: { funnel: 500, retention: 1000, abTest: 2000 },
      labels: SAMPLE_SIZE_THRESHOLDS.labels,
    };
    const e = evaluateSampleSize("funnel", 100, tightened);
    expect(e.belowThreshold).toBe(true);
    expect(e.version).toBe(2);
  });
});

describe("ipInCidr", () => {
  it("matches inside the range and rejects outside", () => {
    expect(ipInCidr("10.1.2.3", "10.0.0.0/8")).toBe(true);
    expect(ipInCidr("11.0.0.1", "10.0.0.0/8")).toBe(false);
    expect(ipInCidr("192.168.1.5", "192.168.1.0/24")).toBe(true);
    expect(ipInCidr("192.168.2.5", "192.168.1.0/24")).toBe(false);
  });

  it("handles /32 and /0 edge cases and rejects malformed input", () => {
    expect(ipInCidr("10.0.0.1", "10.0.0.1/32")).toBe(true);
    expect(ipInCidr("10.0.0.2", "10.0.0.1/32")).toBe(false);
    expect(ipInCidr("8.8.8.8", "0.0.0.0/0")).toBe(true);
    expect(ipInCidr("not-an-ip", "10.0.0.0/8")).toBe(false);
    expect(ipInCidr("10.0.0.1", "10.0.0.0/40")).toBe(false);
  });
});

describe("internal traffic exclusion", () => {
  it("tags an identity as internal via markIdentityInternal", () => {
    markIdentityInternal({ anonId: "anon-qa-1", authUserId: "qa@keelstone" });
    const rec: AnalyticsRecord = { anonId: "anon-qa-1" };
    expect(isInternalIdentity(rec)).toBe(true);
  });

  it("excludes internal records by default but keeps them in the QA view", () => {
    markIdentityInternal({ anonId: "anon-internal" });
    recordIdentitySignal({ anonId: "anon-real" });

    const records: AnalyticsRecord[] = [
      { anonId: "anon-internal" },
      { anonId: "anon-real" },
    ];

    const external = filterInternalTraffic(records);
    expect(external.map((r) => r.anonId)).toEqual(["anon-real"]);

    const internalOnly = filterInternalTraffic(records, {
      keepInternalOnly: true,
    });
    expect(internalOnly.map((r) => r.anonId)).toEqual(["anon-internal"]);
  });

  it("matches blocklisted user ids, fingerprints and ip ranges", () => {
    addInternalTrafficEntries({
      userIds: ["u_blocked"],
      fingerprints: ["fp-bot"],
      ipCidrs: ["10.0.0.0/8"],
    });

    expect(isInternalIdentity({ resolvedUserId: "u_blocked" })).toBe(true);
    expect(isInternalIdentity({ fingerprint: "fp-bot" })).toBe(true);
    expect(isInternalIdentity({ ip: "10.9.9.9" })).toBe(true);
    expect(isInternalIdentity({ ip: "11.9.9.9" })).toBe(false);
    expect(isInternalIdentity({ resolvedUserId: "u_customer" })).toBe(false);
  });

  it("bumps the blocklist version when entries are added", () => {
    const before = getStore().internalTraffic.version;
    addInternalTrafficEntries({ userIds: ["u_x"] });
    expect(getStore().internalTraffic.version).toBe(before + 1);
    // Idempotent: re-adding the same id does not bump the version again.
    addInternalTrafficEntries({ userIds: ["u_x"] });
    expect(getStore().internalTraffic.version).toBe(before + 1);
  });

  it("keeps the internal flag sticky across identity merges", () => {
    // Two anon ids that resolve to the same auth user; only one is tagged.
    markIdentityInternal({ anonId: "anon-a", authUserId: "team@keelstone" });
    recordIdentitySignal({ anonId: "anon-b", authUserId: "team@keelstone" });
    // The merged cluster should still be recognised as internal.
    expect(isInternalIdentity({ authUserId: "team@keelstone" })).toBe(true);
  });
});
