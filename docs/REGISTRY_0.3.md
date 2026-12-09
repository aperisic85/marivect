# Marivect 0.3 — registry increment

Adds site create/list/update/delete and device metadata update. Existing device creation and ingest remain compatible. Site deletion is blocked while a device references it. Device location is optional. Only tenant administrators can mutate; all members may read. Migration 0003 adds columns without rewriting 0001 or 0002.

API (prefix /api/v1/tenants/{tenant}):
- GET /sites: {sites:[{id,name,description,latitude,longitude}]}
- POST /sites: name, optional description, nullable latitude/longitude pair; returns 201 and site.
- PUT /sites/{site}: same body; returns 200 and site.
- DELETE /sites/{site}: 204; 409 if referenced; 404 if absent.
- PUT /devices/{device}: name, nullable site_id, manufacturer, model, serial_number; returns 204. Missing optional fields clear those fields. Unknown site returns 404 (or 409 if concurrently deleted).
- GET /devices: existing response plus site_id, manufacturer, model, serial_number.

Mutations require session, matching Origin and X-CSRF-Token. No device deletion or vendor integration yet. Catalog and numeric channel creation/label editing are implemented by migration 0004; keys and units remain immutable. Catalog presets copy values into channels; no live catalog link or conversion is performed. Build and HTTP tests require CI or local Compose; not executed by authoring environment.

Upgrade: back up database, preserve applied migration files, build API and frontend, run migrator and restart services. Do not remove the data volume.

## Catalog and channels
- GET /catalog: parameters [{code,label,unit,builtin}], units [string].
- POST /catalog: {code,label,unit}; 201; duplicate or reserved code 409.
- GET /devices/{device}/sensors: {sensors:[{id,key,unit,label}]}.
- POST /devices/{device}/sensors: {key,label,unit}; 201 and sensor; 409 for duplicate or 128-channel limit.
- PUT /devices/{device}/sensors/{sensor}: {label}; 204. Existing key, unit and history are untouched.
- Numeric channels only. Units are suggestions, custom units are allowed. No conversion. Existing device-create API remains compatible.
