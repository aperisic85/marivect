use crate::{auth, communication, tenant_tx, ApiError};
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    routing::get,
    Json, Router,
};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use sqlx::{PgPool, Row};
use uuid::Uuid;

pub fn routes() -> Router<PgPool> {
    Router::new()
        .merge(crate::alarms::routes())
        .route("/api/v1/tenants/{tenant}/monitor", get(monitor))
        .route("/api/v1/tenants/{tenant}/fleet", get(fleet).put(save_fleet))
        .route("/api/v1/tenants/{tenant}/devices/{device}/series", get(series))
        .route(
            "/api/v1/tenants/{tenant}/devices/{device}/history",
            get(history),
        )
}
async fn monitor(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let rows=sqlx::query("SELECT d.id,d.name,d.model,s.latitude,s.longitude,s.name AS site,d.expected_interval_seconds AS period,e.last
 FROM devices d LEFT JOIN sites s ON s.tenant_id=d.tenant_id AND s.id=d.site_id
 LEFT JOIN (SELECT device_id,max(received_at) AS last FROM ingestion_events WHERE tenant_id=$1 AND status='processed' GROUP BY device_id) e ON e.device_id=d.id
 WHERE d.tenant_id=$1 ORDER BY d.name,d.id").bind(tenant).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    let now = Utc::now();
    let devices:Vec<_>=rows.iter().map(|r|{
 let last=r.get::<Option<DateTime<Utc>>,_>("last");
 let period=r.get::<Option<i32>,_>("period");
 let state=if last.is_none(){"never_received"}else{communication::reception_state(period,last,now)};
 json!({"lat":r.get::<Option<f64>,_>("latitude"),"lon":r.get::<Option<f64>,_>("longitude"),"id":r.get::<Uuid,_>("id"),"name":r.get::<String,_>("name"),"site":r.get::<Option<String>,_>("site"),"model":r.get::<Option<String>,_>("model"),"last":last,"period":period,"state":state})
 }).collect();
    Ok(Json(json!({"devices":devices})))
}
#[derive(serde::Deserialize)]
struct Range {
    key: String,
    hours: i32,
}
async fn history(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Query(range): Query<Range>,
) -> Result<Json<Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    if !matches!(range.hours, 1 | 6 | 24 | 168 | 720) {
        return Err(ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_interval",
        ));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let end = Utc::now();
    let start = end - chrono::Duration::hours(i64::from(range.hours));
    let points:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_array(m.observed_at,channel_value(m.value_number,s.digital))
 FROM measurements m JOIN sensors s ON (s.tenant_id,s.device_id,s.id)=(m.tenant_id,m.device_id,m.sensor_id)
 WHERE m.tenant_id=$1 AND m.device_id=$2 AND s.key=$3 AND m.observed_at BETWEEN $4 AND $5
 ORDER BY m.observed_at DESC,m.id DESC LIMIT 5001")
 .bind(tenant).bind(device).bind(range.key).bind(start).bind(end).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    let limited = points.len() > 5000;
    let points: Vec<_> = points.into_iter().take(5000).rev().collect();
    Ok(Json(
        json!({"points":points,"limited":limited,"start":start,"end":end}),
    ))
}

#[derive(serde::Deserialize)]
struct Window {
    start: DateTime<Utc>,
    end: DateTime<Utc>,
    minutes: i32,
}
async fn series(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Query(window): Query<Window>,
) -> Result<Json<Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    if window.start >= window.end
        || window.end - window.start > chrono::Duration::days(31)
        || !matches!(window.minutes, 0 | 10 | 60 | 1440)
    {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_range"));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let mut rows: Vec<Value> = sqlx::query_scalar(
        "WITH samples AS (
            SELECT CASE WHEN $5::integer=0 THEN m.observed_at
              ELSE date_bin(make_interval(mins=>greatest(1,$5)),m.observed_at,'2000-01-01 00:00:00+00'::timestamptz)
              END AS stamp, s.key, s.digital, channel_value(m.value_number,s.digital) AS value_number, m.id
            FROM measurements m JOIN sensors s
              ON (s.tenant_id,s.device_id,s.id)=(m.tenant_id,m.device_id,m.sensor_id)
            WHERE m.tenant_id=$1 AND m.device_id=$2 AND m.observed_at >= $3 AND m.observed_at < $4
        ), grouped AS (
            SELECT stamp,key, CASE WHEN $5=0 THEN (array_agg(value_number ORDER BY id DESC))[1]
                WHEN digital THEN max(value_number) ELSE avg(value_number) END AS value FROM samples GROUP BY stamp,key,digital
        )
        SELECT jsonb_build_array(stamp,jsonb_object_agg(key,value)) FROM grouped
        GROUP BY stamp ORDER BY stamp DESC LIMIT 5001",
    )
    .bind(tenant)
    .bind(device)
    .bind(window.start)
    .bind(window.end)
    .bind(window.minutes)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let limited = rows.len() > 5000;
    rows.truncate(5000);
    Ok(Json(json!({"rows":rows,"limited":limited})))
}

async fn fleet(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let columns: Option<Value> = sqlx::query_scalar(
        "SELECT config FROM fleet_settings WHERE tenant_id=$1",
    ).bind(tenant).fetch_optional(&mut *tx).await?;
    let readings: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object(
            'device',s.device_id,'key',s.key,'unit',s.unit,'label',s.label,
            'digital',s.digital,'priority',s.alarm_priority,
            'table_name',m.table_name,'field_name',m.field_name,
            'value',channel_value(v.value_number,s.digital),'time',v.observed_at)
         FROM sensors s
         LEFT JOIN device_latest_values v ON (v.tenant_id,v.sensor_id)=(s.tenant_id,s.id)
         LEFT JOIN campbell_mappings m ON (m.tenant_id,m.sensor_id)=(s.tenant_id,s.id)
         WHERE s.tenant_id=$1 ORDER BY s.key,s.device_id",
    ).bind(tenant).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(json!({"columns":columns,"readings":readings})))
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct FleetColumn {
    name: String,
    key: String,
    overrides: std::collections::BTreeMap<Uuid, String>,
}

async fn save_fleet(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
    Json(columns): Json<Vec<FleetColumn>>,
) -> Result<StatusCode, ApiError> {
    crate::registry::admin(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let rows: Vec<(Uuid,String)> = sqlx::query_as(
        "SELECT d.id,COALESCE(s.key,'') FROM devices d
         LEFT JOIN sensors s ON (s.tenant_id,s.device_id)=(d.tenant_id,d.id)
         WHERE d.tenant_id=$1",
    ).bind(tenant).fetch_all(&mut *tx).await?;
    let mut keys = std::collections::HashSet::new();
    let mut bindings = std::collections::HashSet::new();
    for (device,key) in rows {
        keys.insert(key.clone());
        bindings.insert((device,key));
        bindings.insert((device,String::new()));
    }
    if columns.len() > 12 || columns.iter().any(|c| {
        c.name.trim().is_empty() || c.name.chars().count() > 48 || c.name.contains('\0')
            || (!c.key.is_empty() && !keys.contains(&c.key))
            || c.overrides.iter().any(|(id,k)| !bindings.contains(&(*id,k.clone())))
    }) {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_fleet_columns"));
    }
    sqlx::query(
        "INSERT INTO fleet_settings(tenant_id,config) VALUES ($1,$2)
         ON CONFLICT(tenant_id) DO UPDATE SET config=excluded.config",
    ).bind(tenant).bind(sqlx::types::Json(columns)).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
