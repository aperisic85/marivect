use crate::{auth, tenant_tx, ApiError};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes() -> Router<PgPool> {
    Router::new()
        .route("/api/v1/tenants/{tenant}/alarms", get(list))
        .route("/api/v1/tenants/{tenant}/alarms/{id}/ack", post(ack))
}

async fn list(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "WITH events AS (
           SELECT * FROM alarm_events WHERE tenant_id=$1 AND (cleared_at IS NULL OR acknowledged_at IS NULL)
           UNION ALL
           (SELECT * FROM alarm_events WHERE tenant_id=$1 AND cleared_at IS NOT NULL AND acknowledged_at IS NOT NULL
            ORDER BY started_at DESC LIMIT 200)
         )
         SELECT jsonb_build_object('id',a.id,'device',a.device_id,'name',d.name,'site',l.name,
           'label',coalesce(s.label,s.key),'priority',a.priority,'start',a.started_at,
           'end',a.cleared_at,'reason',a.end_reason,'ack',a.acknowledged_at,'by',a.acknowledged_by,
           'last',v.observed_at,'stale',d.expected_interval_seconds IS NOT NULL AND
                v.received_at < now()-make_interval(secs=>3*d.expected_interval_seconds))
         FROM events a JOIN devices d ON (d.tenant_id,d.id)=(a.tenant_id,a.device_id)
         JOIN sensors s ON (s.tenant_id,s.id)=(a.tenant_id,a.sensor_id)
         LEFT JOIN sites l ON (l.tenant_id,l.id)=(d.tenant_id,d.site_id)
         LEFT JOIN device_latest_values v ON (v.tenant_id,v.sensor_id)=(a.tenant_id,a.sensor_id)
         ORDER BY (a.cleared_at IS NULL) DESC,(a.acknowledged_at IS NULL) DESC,a.priority DESC,a.started_at DESC",
    )
    .bind(tenant)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(json!({"events":rows})))
}

async fn ack(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    let user = auth::session(&db, &headers).await?;
    auth::csrf(&headers, &user)?;
    let member = auth::access(&db, &headers, tenant).await?;
    if !matches!(member.role.as_str(), "operator" | "tenant_admin") {
        return Err(ApiError(StatusCode::FORBIDDEN, "admin_required"));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let result = sqlx::query("UPDATE alarm_events SET acknowledged_at=now(),acknowledged_by=$3
        WHERE tenant_id=$1 AND id=$2 AND acknowledged_at IS NULL")
        .bind(tenant).bind(id).bind(user.email).execute(&mut *tx).await?;
    tx.commit().await?;
    if result.rows_affected() == 0 {
        return Err(ApiError(StatusCode::CONFLICT, "alarm_changed"));
    }
    Ok(StatusCode::NO_CONTENT)
}
