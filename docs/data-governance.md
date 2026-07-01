# Analytics Data Governance Runbook

_This document is the source of truth for analytics data quality. It is linked
directly from the analytics dashboard so every stakeholder consuming the data
can see the standards being applied._

> Status of dependencies (from the approving proposal):
> - **Internal user/QA account audit** — GATED. The blocklist mechanism is in
>   place but seeded empty; populate it from the one-time audit.
> - **Sample-size thresholds** — DEFAULTS below are pending sign-off from
>   product & engineering leadership. They are versioned so they can be
>   tightened as the user base grows.

## 1. Internal Traffic Exclusion

Internal traffic (team members, QA accounts, automated/bot sessions) must not
pollute the metrics used for product decisions.

### How it works

- **Applied at query time, not ingestion time.** Internal sessions are still
  recorded so they remain reviewable in a dedicated internal-only QA view
  (`filterInternalTraffic(records, { keepInternalOnly: true })`). The default
  analytics path excludes them (`filterInternalTraffic(records)`).
- **Primary mechanism: user-ID / fingerprint tagging.** An `internal` flag is
  instrumented at the SDK level and set at account creation, so new team members
  and QA accounts are tagged automatically. This lives on the identity graph
  (`IdentityNode.internal`) and is the robust, VPN-proof signal.
- **Secondary mechanism: IP CIDR ranges.** Best-effort only. Unreliable for
  remote teams on VPNs or dynamic IPs — never rely on it as the sole signal.

### Maintaining the blocklist

The persistent blocklist lives in the store (`internalTraffic`) and is
versioned. Update it via:

- `markIdentityInternal({ anonId, authUserId, fingerprint })` — tag a specific
  identity (call from the account-creation path and the SDK).
- `addInternalTrafficEntries({ userIds, fingerprints, ipCidrs })` — bulk add
  from the audit; bumps `version` and `updatedAt`.

### TODO (gated on audit)

- [ ] Enumerate all known internal user IDs and QA accounts (one-time audit).
- [ ] Load them via `addInternalTrafficEntries` / a seed migration.
- [ ] Wire `markIdentityInternal` into the account-creation handler so internal
      accounts are tagged at creation.
- [ ] Wire the SDK's internal flag through to `recordIdentitySignal({ internal })`.

## 2. Sample-Size Thresholds (Data Quality Standards)

Before a metric is used to make a product decision, it must meet the minimum
sample size for its metric kind. Below the threshold, the result is
statistically unreliable and a warning is surfaced directly in the dashboard.

| Metric kind | Basis          | Minimum n |
| ----------- | -------------- | --------- |
| Funnel      | top-of-funnel  | **50**    |
| Retention   | cohort         | **100**   |
| A/B test    | per variant    | **200**   |

- Thresholds are configurable and **versioned** (`SAMPLE_SIZE_THRESHOLDS.version`)
  so they can be tightened as the user base grows.
- The dashboard renders a `SampleSizeWarning` when a result falls below the
  minimum, linking back to this document.

### Decision rule

> If `n < minimum`, **do not** ship a decision on that metric alone. Either wait
> for more data, widen the window, or combine with a qualitative signal — and
> record the caveat.

## 3. Versioning & change control

- Any change to thresholds bumps `SAMPLE_SIZE_THRESHOLDS.version` and is noted
  here with a date and rationale.
- Any change to the internal blocklist bumps `internalTraffic.version`.

| Version | Date       | Change                          |
| ------- | ---------- | ------------------------------- |
| 1       | initial    | Seed thresholds & empty blocklist |
