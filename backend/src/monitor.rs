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
        .route("/api/v1/tenants/{tenant}/monitor", get(monitor))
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
    let rows=sqlx::query("SELECT d.id,d.name,d.model,s.name AS site,d.expected_interval_seconds AS period,e.last
 FROM devices d LEFT JOIN sites s ON s.tenant_id=d.tenant_id AND s.id=d.site_id
 LEFT JOIN (SELECT device_id,max(received_at) AS last FROM ingestion_events WHERE tenant_id=$1 AND status='processed' GROUP BY device_id) e ON e.device_id=d.id
 WHERE d.tenant_id=$1 ORDER BY d.name,d.id").bind(tenant).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    let now = Utc::now();
    let devices:Vec<_>=rows.iter().map(|r|{
 let last=r.get::<Option<DateTime<Utc>>,_>("last");
 let period=r.get::<Option<i32>,_>("period");
 let state=if last.is_none(){"never_received"}else{communication::reception_state(period,last,now)};
 json!({"id":r.get::<Uuid,_>("id"),"name":r.get::<String,_>("name"),"site":r.get::<Option<String>,_>("site"),"model":r.get::<Option<String>,_>("model"),"last":last,"period":period,"state":state})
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
    let points:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_array(m.observed_at,m.value_number)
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
