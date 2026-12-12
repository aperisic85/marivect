//! Tenant-scoped Campbell configuration; no network requests from the API.
use crate::{auth, campbell, campbell_http, communication, registry, tenant_tx, ApiError};
use crate::campbell_discovery::DiscoveryRequest;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use std::process::Stdio;
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::get,
    Json, Router,
};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::collections::HashSet;
use uuid::Uuid;

pub fn routes() -> Router<PgPool> {
    Router::new().route(
        "/api/v1/tenants/{tenant}/devices/{device}/campbell",
        get(read).put(save).delete(remove),
    ).route(
        "/api/v1/tenants/{tenant}/devices/{device}/campbell/discover",
        axum::routing::post(discover),
    )
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
struct Table {
    table_name: String,
    interval_seconds: i32,
    initial_records: i32,
    selected: bool,
}

#[derive(Serialize, sqlx::FromRow)]
struct Profile {
    endpoint: String,
    clock_offset_minutes: i32,
    credential_ref: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    endpoint: String,
    clock_offset_minutes: i32,
    credential_ref: Option<String>,
    tables: Vec<Table>,
}

impl Input {
    fn valid(&self) -> bool {
        let mut names = HashSet::new();
        campbell_http::parse_endpoint(&self.endpoint).is_some()
            && (-840..=840).contains(&self.clock_offset_minutes)
            && self.credential_ref.as_ref().is_none_or(|s| {
                !s.is_empty()
                    && s.len() <= 64
                    && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
            })
            && self.tables.len() <= 32
            && self.tables.iter().all(|t| {
                campbell::query(&t.table_name, None).is_ok()
                    && names.insert(&t.table_name)
                    && (10..=604800).contains(&t.interval_seconds)
                    && (1..=1000).contains(&t.initial_records)
            })
    }
}

async fn read(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
) -> Result<Json<serde_json::Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM devices WHERE tenant_id=$1 AND id=$2)")
            .bind(tenant)
            .bind(device)
            .fetch_one(&mut *tx)
            .await?;
    if !exists {
        return Err(ApiError(StatusCode::NOT_FOUND, "device_not_found"));
    }
    let profile: Option<Profile> = sqlx::query_as(
        "SELECT endpoint,clock_offset_minutes,credential_ref FROM campbell_profiles WHERE tenant_id=$1 AND device_id=$2",
    )
    .bind(tenant)
    .bind(device)
    .fetch_optional(&mut *tx)
    .await?;
    let tables: Vec<Table> = sqlx::query_as(
        "SELECT table_name,interval_seconds,initial_records,selected FROM campbell_tables WHERE tenant_id=$1 AND device_id=$2 ORDER BY table_name",
    )
    .bind(tenant)
    .bind(device)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(
        serde_json::json!({"profile":profile,"tables":tables,"polling_implemented":false}),
    ))
}

async fn save(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(input): Json<Input>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    if !input.valid() {
        return Err(ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_campbell_profile",
        ));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    communication::lock_device(&mut tx, tenant, device).await?;
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM devices WHERE tenant_id=$1 AND id=$2)")
            .bind(tenant)
            .bind(device)
            .fetch_one(&mut *tx)
            .await?;
    if !exists {
        return Err(ApiError(StatusCode::NOT_FOUND, "device_not_found"));
    }
    sqlx::query(
        "INSERT INTO campbell_profiles(tenant_id,device_id,endpoint,clock_offset_minutes,credential_ref) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,device_id) DO UPDATE SET endpoint=excluded.endpoint,clock_offset_minutes=excluded.clock_offset_minutes,credential_ref=excluded.credential_ref",
    )
    .bind(tenant)
    .bind(device)
    .bind(input.endpoint)
    .bind(input.clock_offset_minutes)
    .bind(input.credential_ref)
    .execute(&mut *tx)
    .await?;
    let table_names: Vec<String> = input.tables.iter().map(|t| t.table_name.clone()).collect();
    sqlx::query("DELETE FROM campbell_tables WHERE tenant_id=$1 AND device_id=$2 AND NOT (table_name=ANY($3))")
        .bind(tenant)
        .bind(device)
        .bind(table_names)
        .execute(&mut *tx)
        .await?;
    for table in input.tables {
        sqlx::query(
            "INSERT INTO campbell_tables(tenant_id,device_id,table_name,interval_seconds,initial_records,selected) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,device_id,table_name) DO UPDATE SET interval_seconds=excluded.interval_seconds,initial_records=excluded.initial_records,selected=excluded.selected",
        )
        .bind(tenant)
        .bind(device)
        .bind(table.table_name)
        .bind(table.interval_seconds)
        .bind(table.initial_records)
        .bind(table.selected)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    communication::lock_device(&mut tx, tenant, device).await?;
    sqlx::query("DELETE FROM campbell_profiles WHERE tenant_id=$1 AND device_id=$2")
        .bind(tenant)
        .bind(device)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

// The only outbound API request goes to a fixed internal service. No target URL is
// interpolated into the command, and device credentials are sent via stdin.
async fn relay(input: DiscoveryRequest) -> anyhow::Result<serde_json::Value> {
    let body = serde_json::to_vec(&input)?;
    let mut child = tokio::process::Command::new("curl")
        .args([
            "-q", "--noproxy", "*", "--silent", "--fail", "--max-time", "23",
            "--connect-timeout", "3", "--header", "Content-Type: application/json",
            "--data-binary", "@-", "http://campbell-discovery:8081/discover",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()?;
    let mut stdin = child.stdin.take().ok_or_else(|| anyhow::anyhow!("stdin"))?;
    stdin.write_all(&body).await?;
    stdin.shutdown().await?;
    drop(stdin);
    let stdout = child.stdout.take().ok_or_else(|| anyhow::anyhow!("stdout"))?;
    let mut result = Vec::new();
    stdout.take(524289).read_to_end(&mut result).await?;
    anyhow::ensure!(result.len() <= 524288, "response too large");
    anyhow::ensure!(child.wait().await?.success(), "discovery failed");
    Ok(serde_json::from_slice(&result)?)
}

static DISCOVERY_SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);

async fn discover(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(input): Json<DiscoveryRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    if !input.valid() {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_discovery"));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM devices WHERE tenant_id=$1 AND id=$2)")
            .bind(tenant).bind(device).fetch_one(&mut *tx).await?;
    tx.commit().await?;
    if !exists {
        return Err(ApiError(StatusCode::NOT_FOUND, "device_not_found"));
    }
    let _permit = DISCOVERY_SLOTS.try_acquire().map_err(|_| ApiError(StatusCode::TOO_MANY_REQUESTS, "discovery_busy"))?;
    relay(input).await.map(Json).map_err(|_| ApiError(StatusCode::BAD_GATEWAY, "campbell_unreachable"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_ddns_and_rejects_duplicate_tables() {
        let mut input = Input {
            endpoint: "192.168.10.20:80".into(),
            clock_offset_minutes: 60,
            credential_ref: Some("LOGGER_A".into()),
            tables: vec![],
        };
        assert!(input.valid());
        input.endpoint = "sample.ddns.net:8010".into();
        assert!(input.valid());
        for _ in 0..2 {
            input.tables.push(Table {
                table_name: "Measurements_10min".into(),
                interval_seconds: 600,
                initial_records: 3,
                selected: true,
            });
        }
        assert!(!input.valid());
    }
}
