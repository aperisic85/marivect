# Marivect 0.4 — mapped JSON push increment

External field names are mapped to existing numeric channels per device. The device's existing bearer credential determines tenant and device. A mapping is one-to-one, exact case, and requires the original measurement unit to match the channel. No conversion.

POST /api/v1/ingest/mapped
Authorization: Bearer <device token>
Content-Type: application/json

```json
{"message_id":"station:123","observed_at":"2026-12-09T08:00:00Z","measurements":[{"field":"BattV_Avg","value":12.6,"unit":"V"}]}
```

This is Marivect's own adapter JSON contract, not Campbell's native protocol. It can be sent by a gateway or a compatible custom datalogger program. The existing normalized endpoint remains unchanged. Message IDs share the device namespace; a conflicting payload returns 409. Mapped raw payload is retained before normalization; identical retry after changing mapping returns the original event. Configuration and ingestion use the same transaction advisory lock.

GET /api/v1/tenants/{tenant}/devices/{device}/communication returns mappings, last_received_at, normalized_push, mapped_push, pull_implemented. PUT with {"mappings":[{"external_key":"BattV_Avg","sensor_id":"<uuid>"}]} replaces all mappings atomically; empty array disables mapped ingestion for new events. Admin session, Origin and CSRF required. Last received timestamp is not an online status.

Migration 0005 preserves existing data. Native Campbell HTTP/PakBus transport, poll scheduler, retry logs, integration credentials and general multi-source registry remain unimplemented. Tests added, CI pending.

## 0.4.1 — reception monitoring
GET communication also returns expected_interval_seconds (nullable), reception_state and checked_at. PUT /communication/interval with {"expected_interval_seconds":600} configures the interval; null disables it. Admin, Origin and CSRF required. Allowed 10–604800 seconds. State: unconfigured if interval null; never_received if no processed event; receiving up to one interval; delayed up to three; stale after three. Duplicate retries do not refresh last_received_at. This is reception freshness, not physical connectivity. Migration 0006. Tests added, execution pending.

## 0.4.2 — durable scheduler simulator
GET/PUT /api/v1/tenants/{tenant}/devices/{device}/poll-simulator. PUT requires admin session, Origin and CSRF, with sensor_id, interval_seconds (10–604800), enabled. GET returns nullable schedule, next_due_at, last_run_at and run_count. Worker checks due schedules every 5 seconds and atomically advances each due schedule under tenant RLS. Concurrent workers cannot increment the same due cycle twice. No network request, measurement, cursor or physical success is simulated. Real transport, leases and retry policy remain pending. Migration 0007; CI verification pending.

## 0.4.3 — Campbell decoder foundation
Rust module campbell.rs parses documented CSIJSON head.fields and data rows, validates row width, exact numeric field and unit, and explicit clock offset. Builds DataQuery most-recent and inclusive since-record paths. No HTTP transport, cursor persistence or scheduler integration yet. Firmware and physical response must be verified before enabling network polling. Documentation: https://help.campbellsci.com/datalogger-api/ and https://help.campbellsci.com/crbasic/cr300/Content/Info/webserverapicommands1.htm . No migration required. Unit tests added; CI pending.

## 0.4.4 — read-only HTTP probe
Actual bounded HTTP DataQuery via curl (already in runtime image), exact deployment allowlist of private IPv4 endpoints, no redirects or proxy. Separate tools-profile container with egress only. No auth, worker integration, ingestion or durable cursor yet. No migration. Run probe against actual logger to establish firmware response schema. CI pending.

## 0.4.5 — datalog-all compatibility
Optional u64 record number, nullable data and units, finite numeric strings; authenticated DataQuery and BrowseSymbols (type 6 tables) via isolated probe. Basic credentials supplied through stdin, deployment environment only. HTTP is plaintext; restrict to trusted network. No automatic polling, GUI, durable cursor or migration. No real-device verification yet.

## 0.4.6 — Campbell configuration registry
Migration 0008, tenant-scoped profile and up to 32 tables, atomic replace, admin/CSRF validation, exact deployment-approved endpoint, fixed clock offset, initial records and interval. Credential reference is metadata only; no secrets stored or resolved. Configuration UI only, no automatic polling or network discovery from GUI. CLI probe remains available. CI pending.

## 0.5.0 — clean operational UI
No simulator routes or worker execution. Existing migration 0007 remains intact. Bootstrap supports creating a real organization without seed. Device registration allows zero initial channels. Campbell profile and real read-only probe remain; automatic PULL is not yet implemented.

## 0.5.2 — DNS/DDNS endpoints
Migration 0009 expands endpoint to 259 characters. Tenant administrator stores host:port without deployment allowlist. API remains network-isolated; operator CLI resolves and pins IPv4, blocks loopback/link-local and redirects. GUI credentials and automated polling remain pending.
