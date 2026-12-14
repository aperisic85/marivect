use crate::{auth, registry, tenant_tx, ApiError};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, put},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes() -> Router<PgPool> {
    Router::new()
        .route(
            "/api/v1/tenants/{tenant}/catalog",
            get(catalog).post(create_parameter),
        )
        .route(
            "/api/v1/tenants/{tenant}/devices/{device}/sensors",
            get(sensors).post(add_sensor),
        )
        .route(
            "/api/v1/tenants/{tenant}/devices/{device}/sensors/{sensor}",
            put(rename_sensor),
        )
}

#[derive(Serialize, sqlx::FromRow)]
struct Parameter {
    code: String,
    label: String,
    unit: String,
    builtin: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ParameterInput {
    code: String,
    label: String,
    unit: String,
}

fn valid_key(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn valid_unit(s: &str) -> bool {
    s.len() <= 32 && !s.chars().any(char::is_control)
}

fn conflict(e: sqlx::Error) -> ApiError {
    if e.as_database_error()
        .is_some_and(|e| e.is_unique_violation())
    {
        ApiError(StatusCode::CONFLICT, "duplicate_key")
    } else {
        e.into()
    }
}

async fn catalog(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
) -> Result<Json<serde_json::Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let parameters: Vec<Parameter> = sqlx::query_as(
        "SELECT code,label,unit,true AS builtin FROM measurement_parameters UNION ALL SELECT code,label,unit,false AS builtin FROM tenant_measurement_parameters WHERE tenant_id=$1 ORDER BY label,code",
    )
    .bind(tenant)
    .fetch_all(&mut *tx)
    .await?;
    let mut units: Vec<String> = parameters.iter().map(|p| p.unit.clone()).collect();
    units.extend(
        [
            "", "V", "mV", "A", "mA", "degC", "K", "%", "Pa", "hPa", "bar", "m/s", "km/h", "deg",
            "m", "cm", "mm", "s", "Hz", "W", "Wh", "Ah", "dB", "dBm", "kn",
        ]
        .map(str::to_owned),
    );
    units.sort();
    units.dedup();
    tx.commit().await?;
    Ok(Json(
        serde_json::json!({"parameters":parameters,"units":units}),
    ))
}

async fn create_parameter(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
    Json(input): Json<ParameterInput>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    if !valid_key(&input.code) || !registry::valid_name(&input.label) || !valid_unit(&input.unit) {
        return Err(ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_parameter",
        ));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let reserved: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM measurement_parameters WHERE code=$1)")
            .bind(&input.code)
            .fetch_one(&mut *tx)
            .await?;
    if reserved {
        return Err(ApiError(StatusCode::CONFLICT, "duplicate_key"));
    }
    sqlx::query(
        "INSERT INTO tenant_measurement_parameters(tenant_id,code,label,unit) VALUES($1,$2,$3,$4)",
    )
    .bind(tenant)
    .bind(input.code)
    .bind(input.label.trim())
    .bind(input.unit)
    .execute(&mut *tx)
    .await
    .map_err(conflict)?;
    tx.commit().await?;
    Ok(StatusCode::CREATED)
}

#[derive(Serialize, sqlx::FromRow)]
struct Sensor {
    alarm_priority: i16,
    digital: bool,
    id: Uuid,
    key: String,
    unit: String,
    label: Option<String>,
}

async fn sensors(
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
    let rows: Vec<Sensor> = sqlx::query_as(
        "SELECT id,key,unit,label,digital,alarm_priority FROM sensors WHERE tenant_id=$1 AND device_id=$2 ORDER BY key",
    )
    .bind(tenant)
    .bind(device)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(serde_json::json!({"sensors":rows})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SensorInput {
    alarm_priority: Option<i16>,
    #[serde(default)]
    digital: bool,
    key: String,
    label: String,
    unit: String,
}

async fn add_sensor(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(input): Json<SensorInput>,
) -> Result<(StatusCode, Json<Sensor>), ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    if input.alarm_priority.is_some_and(|p| !(0..=3).contains(&p)) || !valid_key(&input.key) || !registry::valid_name(&input.label) || !valid_unit(&input.unit) {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_sensor"));
    }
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
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text || ':' || $2::uuid::text, 0))")
        .bind(tenant)
        .bind(device)
        .execute(&mut *tx)
        .await?;
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM sensors WHERE tenant_id=$1 AND device_id=$2")
            .bind(tenant)
            .bind(device)
            .fetch_one(&mut *tx)
            .await?;
    if count >= 128 {
        return Err(ApiError(StatusCode::CONFLICT, "sensor_limit"));
    }
    let sensor = sqlx::query_as(
        "INSERT INTO sensors(id,tenant_id,device_id,key,unit,label,digital,alarm_priority) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,key,unit,label,digital,alarm_priority",
    )
    .bind(Uuid::new_v4())
    .bind(tenant)
    .bind(device)
    .bind(input.key)
    .bind(input.unit)
    .bind(input.label.trim())
    .bind(input.digital)
    .bind(input.alarm_priority.unwrap_or(2))
    .fetch_one(&mut *tx)
    .await
    .map_err(conflict)?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(sensor)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Rename {
    alarm_priority: Option<i16>,
    digital: Option<bool>,
    label: String,
}

async fn rename_sensor(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device, sensor)): Path<(Uuid, Uuid, Uuid)>,
    Json(input): Json<Rename>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    if !registry::valid_name(&input.label) || input.alarm_priority.is_some_and(|p| !(0..=3).contains(&p)) {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_sensor"));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let result =
        sqlx::query("UPDATE sensors SET label=$4,digital=COALESCE($5,digital),alarm_priority=COALESCE($6,alarm_priority) WHERE tenant_id=$1 AND device_id=$2 AND id=$3")
            .bind(tenant)
            .bind(device)
            .bind(sensor)
            .bind(input.label.trim())
            .bind(input.digital)
            .bind(input.alarm_priority)
            .execute(&mut *tx)
            .await?;
    if result.rows_affected() == 0 {
        return Err(ApiError(StatusCode::NOT_FOUND, "sensor_not_found"));
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_channel_key_and_unit() {
        assert!(valid_key("battery_voltage"));
        assert!(!valid_key("battery voltage"));
        assert!(valid_unit("degC"));
        assert!(!valid_unit("V\n"));
    }
}
