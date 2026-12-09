//! Explicit development simulator. No physical transport and no fabricated device response.
use crate::{auth, communication, registry, tenant_tx, ApiError};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::get,
    Json, Router,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes() -> Router<PgPool> {
    Router::new().route(
        "/api/v1/tenants/{tenant}/devices/{device}/poll-simulator",
        get(status).put(configure),
    )
}

#[derive(Serialize, sqlx::FromRow)]
struct Schedule {
    sensor_id: Uuid,
    interval_seconds: i32,
    enabled: bool,
    next_due_at: DateTime<Utc>,
    last_run_at: Option<DateTime<Utc>>,
    run_count: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    sensor_id: Uuid,
    interval_seconds: i32,
    enabled: bool,
}

async fn status(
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
    let schedule: Option<Schedule> = sqlx::query_as(
        "SELECT sensor_id,interval_seconds,enabled,next_due_at,last_run_at,run_count FROM poll_schedules WHERE tenant_id=$1 AND device_id=$2",
    )
    .bind(tenant)
    .bind(device)
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(
        serde_json::json!({"schedule":schedule,"mode":"scheduler_simulator"}),
    ))
}

async fn configure(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(input): Json<Input>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    if !(10..=604800).contains(&input.interval_seconds) {
        return Err(ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_interval",
        ));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    communication::lock_device(&mut tx, tenant, device).await?;
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sensors WHERE tenant_id=$1 AND device_id=$2 AND id=$3)",
    )
    .bind(tenant)
    .bind(device)
    .bind(input.sensor_id)
    .fetch_one(&mut *tx)
    .await?;
    if !exists {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_sensor"));
    }
    sqlx::query(
        "INSERT INTO poll_schedules(tenant_id,device_id,sensor_id,interval_seconds,enabled) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,device_id) DO UPDATE SET sensor_id=excluded.sensor_id,interval_seconds=excluded.interval_seconds,enabled=excluded.enabled,next_due_at=now()",
    )
    .bind(tenant)
    .bind(device)
    .bind(input.sensor_id)
    .bind(input.interval_seconds)
    .bind(input.enabled)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(sqlx::FromRow)]
struct Due {
    tenant_id: Uuid,
    device_id: Uuid,
}

/// Executes a real database scheduling cycle, but deliberately does not write
/// measurements: this simulator tests scheduling, not device communication.
/// Row locking and the due predicate prevent double execution across workers.
pub async fn tick(db: &PgPool) -> Result<u64, sqlx::Error> {
    let due: Vec<Due> = sqlx::query_as("SELECT * FROM due_poll_schedules()")
        .fetch_all(db)
        .await?;
    let mut processed = 0;
    for job in due {
        let mut tx = tenant_tx(db, job.tenant_id).await?;
        let result = sqlx::query(
            "UPDATE poll_schedules SET last_run_at=now(),run_count=run_count+1,next_due_at=now()+make_interval(secs=>interval_seconds) WHERE tenant_id=$1 AND device_id=$2 AND enabled AND next_due_at<=now()",
        )
        .bind(job.tenant_id)
        .bind(job.device_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        processed += result.rows_affected();
    }
    Ok(processed)
}
