//! Tenant-scoped Campbell configuration; no network requests from the API.
use crate::{auth, campbell, campbell_http, communication, registry, tenant_tx, ApiError};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::get,
    Json, Router,
};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::{collections::HashSet, net::SocketAddrV4};
use uuid::Uuid;

pub fn routes() -> Router<PgPool> {
    Router::new().route(
        "/api/v1/tenants/{tenant}/devices/{device}/campbell",
        get(read).put(save).delete(remove),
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
    fn valid(&self, allowlist: &str) -> bool {
        let mut names = HashSet::new();
        self.endpoint
            .parse::<SocketAddrV4>()
            .is_ok_and(|e| campbell_http::approved(e, allowlist))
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
    let allowlist = std::env::var("CAMPBELL_ALLOWED_ENDPOINTS").unwrap_or_default();
    if !input.valid(&allowlist) {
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
    sqlx::query("DELETE FROM campbell_tables WHERE tenant_id=$1 AND device_id=$2")
        .bind(tenant)
        .bind(device)
        .execute(&mut *tx)
        .await?;
    for table in input.tables {
        sqlx::query(
            "INSERT INTO campbell_tables(tenant_id,device_id,table_name,interval_seconds,initial_records,selected) VALUES($1,$2,$3,$4,$5,$6)",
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_unapproved_endpoint_and_duplicate_tables() {
        let mut input = Input {
            endpoint: "192.168.10.20:80".into(),
            clock_offset_minutes: 60,
            credential_ref: Some("LOGGER_A".into()),
            tables: vec![],
        };
        assert!(!input.valid(""));
        assert!(input.valid("192.168.10.20:80"));
        for _ in 0..2 {
            input.tables.push(Table {
                table_name: "Measurements_10min".into(),
                interval_seconds: 600,
                initial_records: 3,
                selected: true,
            });
        }
        assert!(!input.valid("192.168.10.20:80"));
    }
}
