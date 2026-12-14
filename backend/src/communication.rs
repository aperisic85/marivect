use crate::{auth, registry, tenant_tx, ApiError};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::get,
    Json, Router,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Transaction};
use std::collections::HashSet;
use uuid::Uuid;

pub fn routes() -> Router<PgPool> {
    Router::new()
        .route(
            "/api/v1/tenants/{tenant}/devices/{device}/communication",
            get(status).put(configure),
        )
        .route(
            "/api/v1/tenants/{tenant}/devices/{device}/communication/interval",
            axum::routing::put(set_interval),
        )
}

#[derive(Deserialize, Serialize, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
struct Mapping {
    external_key: String,
    sensor_id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Configuration {
    mappings: Vec<Mapping>,
}

pub async fn lock_device(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    device: Uuid,
) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text || ':' || $2::uuid::text, 0))")
        .bind(tenant)
        .bind(device)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

async fn ensure_device(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    device: Uuid,
) -> Result<(), ApiError> {
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM devices WHERE tenant_id=$1 AND id=$2)")
            .bind(tenant)
            .bind(device)
            .fetch_one(&mut **tx)
            .await?;
    if !exists {
        return Err(ApiError(StatusCode::NOT_FOUND, "device_not_found"));
    }
    Ok(())
}

async fn status(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
) -> Result<Json<serde_json::Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    ensure_device(&mut tx, tenant, device).await?;
    let mappings: Vec<Mapping> = sqlx::query_as(
        "SELECT external_key,sensor_id FROM push_mappings WHERE tenant_id=$1 AND device_id=$2 ORDER BY external_key",
    )
    .bind(tenant)
    .bind(device)
    .fetch_all(&mut *tx)
    .await?;
    let last: Option<DateTime<Utc>> = sqlx::query_scalar(
        "SELECT max(received_at) FROM ingestion_events WHERE tenant_id=$1 AND device_id=$2 AND status='processed'",
    )
    .bind(tenant)
    .bind(device)
    .fetch_one(&mut *tx)
    .await?;
    let interval: Option<i32> = sqlx::query_scalar(
        "SELECT expected_interval_seconds FROM devices WHERE tenant_id=$1 AND id=$2",
    )
    .bind(tenant)
    .bind(device)
    .fetch_one(&mut *tx)
    .await?;
    let now = Utc::now();
    let state = reception_state(interval, last, now);
    tx.commit().await?;
    Ok(Json(serde_json::json!({
        "expected_interval_seconds": interval,
        "reception_state": state,
        "checked_at": now,
        "mappings": mappings,
        "last_received_at": last,
        "normalized_push": true,
        "mapped_push": !mappings.is_empty(),
        "pull_implemented": true
    })))
}

pub(crate) fn reception_state(
    interval: Option<i32>,
    last: Option<DateTime<Utc>>,
    now: DateTime<Utc>,
) -> &'static str {
    match (interval, last) {
        (None, _) => "unconfigured",
        (Some(_), None) => "never_received",
        (Some(seconds), Some(last)) => {
            let age = now.signed_duration_since(last);
            let period = chrono::Duration::seconds(i64::from(seconds));
            if age <= period {
                "receiving"
            } else if age <= period * 3 {
                "delayed"
            } else {
                "stale"
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct IntervalInput {
    expected_interval_seconds: Option<i32>,
}

async fn set_interval(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(input): Json<IntervalInput>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    if input
        .expected_interval_seconds
        .is_some_and(|s| !(10..=604800).contains(&s))
    {
        return Err(ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_interval",
        ));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let result =
        sqlx::query("UPDATE devices SET expected_interval_seconds=$3 WHERE tenant_id=$1 AND id=$2")
            .bind(tenant)
            .bind(device)
            .bind(input.expected_interval_seconds)
            .execute(&mut *tx)
            .await?;
    if result.rows_affected() == 0 {
        return Err(ApiError(StatusCode::NOT_FOUND, "device_not_found"));
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

fn valid_external_key(key: &str) -> bool {
    !key.trim().is_empty() && key.len() <= 120 && !key.chars().any(char::is_control)
}

async fn configure(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(input): Json<Configuration>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    let mut keys = HashSet::new();
    let mut ids = HashSet::new();
    if input.mappings.len() > 128
        || !input.mappings.iter().all(|m| {
            valid_external_key(&m.external_key)
                && keys.insert(&m.external_key)
                && ids.insert(m.sensor_id)
        })
    {
        return Err(ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_mapping",
        ));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    ensure_device(&mut tx, tenant, device).await?;
    lock_device(&mut tx, tenant, device).await?;
    for m in &input.mappings {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM sensors WHERE tenant_id=$1 AND device_id=$2 AND id=$3 AND formula IS NULL)",
        )
        .bind(tenant)
        .bind(device)
        .bind(m.sensor_id)
        .fetch_one(&mut *tx)
        .await?;
        if !exists {
            return Err(ApiError(
                StatusCode::UNPROCESSABLE_ENTITY,
                "invalid_mapping",
            ));
        }
    }
    sqlx::query("DELETE FROM push_mappings WHERE tenant_id=$1 AND device_id=$2")
        .bind(tenant)
        .bind(device)
        .execute(&mut *tx)
        .await?;
    for m in input.mappings {
        sqlx::query(
            "INSERT INTO push_mappings(tenant_id,device_id,external_key,sensor_id) VALUES($1,$2,$3,$4)",
        )
        .bind(tenant)
        .bind(device)
        .bind(m.external_key)
        .bind(m.sensor_id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExternalEvent {
    pub message_id: String,
    pub observed_at: DateTime<Utc>,
    pub measurements: Vec<ExternalReading>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExternalReading {
    pub field: String,
    pub value: f64,
    pub unit: String,
}

impl ExternalEvent {
    pub fn validate(&self) -> Result<(), ApiError> {
        let mut keys = HashSet::new();
        if self.message_id.is_empty()
            || self.message_id.len() > 128
            || self.measurements.is_empty()
            || self.measurements.len() > 128
            || !self.measurements.iter().all(|m| {
                valid_external_key(&m.field)
                    && m.value.is_finite()
                    && m.unit.len() <= 32
                    && keys.insert(&m.field)
            })
        {
            return Err(ApiError(
                StatusCode::UNPROCESSABLE_ENTITY,
                "invalid_measurement",
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reception_boundaries() {
        let now = Utc::now();
        let past = |s| now - chrono::Duration::seconds(s);
        assert_eq!(reception_state(None, Some(now), now), "unconfigured");
        assert_eq!(reception_state(Some(60), None, now), "never_received");
        assert_eq!(reception_state(Some(60), Some(past(60)), now), "receiving");
        assert_eq!(reception_state(Some(60), Some(past(61)), now), "delayed");
        assert_eq!(reception_state(Some(60), Some(past(180)), now), "delayed");
        assert_eq!(reception_state(Some(60), Some(past(181)), now), "stale");
    }

    #[test]
    fn external_keys_allow_vendor_fields() {
        assert!(valid_external_key("BattV_Avg"));
        assert!(valid_external_key("Table.Field[1]"));
        assert!(!valid_external_key(" "));
        assert!(!valid_external_key("field\n"));
    }
}
