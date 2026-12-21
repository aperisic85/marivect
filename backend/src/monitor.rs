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
        .route("/api/v1/tenants/{tenant}/devices/{device}/gps",axum::routing::put(configure_gps))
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
    let rows=sqlx::query("SELECT d.id,d.name,d.model,CASE WHEN g.device_id IS NULL THEN s.latitude ELSE g.lat END AS latitude,
 CASE WHEN g.device_id IS NULL THEN s.longitude ELSE g.lon END AS longitude,
 s.latitude AS site_lat,s.longitude AS site_lon,
 CASE WHEN g.device_id IS NOT NULL THEN jsonb_build_object('north',n.key,'east',z.key,
 'anchor_lat',g.anchor_lat,'anchor_lon',g.anchor_lon,'radius',g.radius,'metres',g.metres,'stamp',g.stamp,
 'stale',g.stamp IS NULL OR g.stamp<now()-make_interval(secs=>3*coalesce(d.expected_interval_seconds,600))) END AS gps,s.name AS site,d.expected_interval_seconds AS period,e.last
 FROM devices d LEFT JOIN gps_fences g ON (g.tenant_id,g.device_id)=(d.tenant_id,d.id)
 LEFT JOIN sensors n ON n.tenant_id=g.tenant_id AND n.id=g.north
 LEFT JOIN sensors z ON z.tenant_id=g.tenant_id AND z.id=g.east
 LEFT JOIN sites s ON s.tenant_id=d.tenant_id AND s.id=d.site_id
 LEFT JOIN (SELECT device_id,max(received_at) AS last FROM ingestion_events WHERE tenant_id=$1 AND status='processed' GROUP BY device_id) e ON e.device_id=d.id
 WHERE d.tenant_id=$1 ORDER BY d.name,d.id").bind(tenant).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    let now = Utc::now();
    let devices:Vec<_>=rows.iter().map(|r|{
 let last=r.get::<Option<DateTime<Utc>>,_>("last");
 let period=r.get::<Option<i32>,_>("period");
 let state=if last.is_none(){"never_received"}else{communication::reception_state(period,last,now)};
 json!({"gps":r.get::<Option<Value>,_>("gps"),"site_lat":r.get::<Option<f64>,_>("site_lat"),"site_lon":r.get::<Option<f64>,_>("site_lon"),"lat":r.get::<Option<f64>,_>("latitude"),"lon":r.get::<Option<f64>,_>("longitude"),"id":r.get::<Uuid,_>("id"),"name":r.get::<String,_>("name"),"site":r.get::<Option<String>,_>("site"),"model":r.get::<Option<String>,_>("model"),"last":last,"period":period,"state":state})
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

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Fence {
    north: String,
    east: String,
    anchor_lat: f64,
    anchor_lon: f64,
    radius: i32,
}

async fn configure_gps(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant,device)): Path<(Uuid,Uuid)>,
    Json(input): Json<Option<Fence>>,
) -> Result<StatusCode, ApiError> {
    crate::registry::admin(&db,&headers,tenant).await?;
    let mut tx=tenant_tx(&db,tenant).await?;
    communication::lock_device(&mut tx,tenant,device).await?;
    sqlx::query("UPDATE alarm_events SET cleared_at=greatest(now(),started_at),end_reason='disabled'
        WHERE tenant_id=$1 AND device_id=$2 AND condition='geofence' AND cleared_at IS NULL")
        .bind(tenant).bind(device).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM gps_fences WHERE tenant_id=$1 AND device_id=$2")
        .bind(tenant).bind(device).execute(&mut *tx).await?;
    if let Some(g)=input {
        let invalid=|| ApiError(StatusCode::UNPROCESSABLE_ENTITY,"invalid_gps");
        if !(1..=100000).contains(&g.radius) || !(-90.0..=90.0).contains(&g.anchor_lat)
            || !(-180.0..=180.0).contains(&g.anchor_lon) || g.north==g.east {
            return Err(invalid());
        }
        let result=sqlx::query("INSERT INTO gps_fences(tenant_id,device_id,north,east,anchor_lat,anchor_lon,radius)
            SELECT n.tenant_id,n.device_id,n.id,e.id,$5,$6,$7 FROM sensors n JOIN sensors e USING(tenant_id,device_id)
            WHERE n.tenant_id=$1 AND n.device_id=$2 AND n.key=$3 AND e.key=$4 AND NOT n.digital AND NOT e.digital
            FOR UPDATE OF n,e")
            .bind(tenant).bind(device).bind(g.north).bind(g.east).bind(g.anchor_lat).bind(g.anchor_lon)
            .bind(g.radius).execute(&mut *tx).await?;
        if result.rows_affected()!=1 {return Err(invalid());}
        sqlx::query("SELECT gps_evaluate($1,$2)").bind(tenant).bind(device).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
