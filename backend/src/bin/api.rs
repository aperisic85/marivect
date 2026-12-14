use axum::{
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use marivect::{
    authenticate, communication, tenant_tx, ApiError, PushEvent, Reading, SourceIdentity,
};
use sqlx::{PgPool, Postgres, Row, Transaction};
use tower_http::trace::TraceLayer;
use uuid::Uuid;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    marivect::logging();
    let db = marivect::pool().await?;
    let app = Router::new()
        .merge(marivect::auth::routes())
        .merge(marivect::console::routes())
        .route("/health/live", get(|| async { "ok" }))
        .route("/health/ready", get(ready))
        .route("/api/v1/ingest/push", post(push))
        .route("/api/v1/ingest/mapped", post(mapped_push))
        .route("/api/v1/source/latest", get(latest))
        .layer(axum::middleware::from_fn(no_store))
        .layer(DefaultBodyLimit::max(65536))
        .layer(TraceLayer::new_for_http())
        .with_state(db);
    let listener = tokio::net::TcpListener::bind("0.0.0.0:8080").await?;
    tracing::info!("API listening on :8080");
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown())
        .await?;
    Ok(())
}
async fn shutdown() {
    #[cfg(unix)]
    {
        let mut terminate =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                .expect("signal handler");
        tokio::select! { _=tokio::signal::ctrl_c()=>{}, _=terminate.recv()=>{} }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}
async fn ready(State(db): State<PgPool>) -> Result<&'static str, ApiError> {
    sqlx::query("SELECT 1 FROM devices LIMIT 0")
        .execute(&db)
        .await
        .map_err(|_| ApiError(StatusCode::SERVICE_UNAVAILABLE, "not_ready"))?;
    Ok("ready")
}
async fn push(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Json(event): Json<PushEvent>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let identity = authenticate(&db, &headers).await?;
    event
        .validate(chrono::Utc::now())
        .map_err(|code| ApiError(StatusCode::UNPROCESSABLE_ENTITY, code))?;
    let mut tx = tenant_tx(&db, identity.tenant_id).await?;
    communication::lock_device(&mut tx, identity.tenant_id, identity.device_id).await?;
    let payload = serde_json::to_value(&event).expect("validated JSON");
    if let Some(result) = duplicate(&mut tx, &identity, &event.message_id, &payload).await? {
        return Ok(result);
    }
    persist(tx, identity, event, payload).await
}

async fn duplicate(
    tx: &mut Transaction<'_, Postgres>,
    identity: &SourceIdentity,
    message_id: &str,
    payload: &serde_json::Value,
) -> Result<Option<Json<serde_json::Value>>, ApiError> {
    if let Some(existing)=sqlx::query("SELECT id,payload FROM ingestion_events WHERE tenant_id=$1 AND device_id=$2 AND message_id=$3")
        .bind(identity.tenant_id).bind(identity.device_id).bind(message_id).fetch_optional(&mut **tx).await? {
        let old:serde_json::Value=existing.get("payload");
        if &old!=payload { return Err(ApiError(StatusCode::CONFLICT,"message_id_conflict")); }
        let id:Uuid=existing.get("id");
        return Ok(Some(Json(serde_json::json!({"event_id":id,"status":"processed","duplicate":true}))));
    }
    Ok(None)
}

async fn mapped_push(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Json(raw): Json<communication::ExternalEvent>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let identity = authenticate(&db, &headers).await?;
    raw.validate()?;
    let mut tx = tenant_tx(&db, identity.tenant_id).await?;
    communication::lock_device(&mut tx, identity.tenant_id, identity.device_id).await?;
    let payload = serde_json::json!({"protocol":"mapped_json_v1","event":&raw});
    if let Some(result) = duplicate(&mut tx, &identity, &raw.message_id, &payload).await? {
        return Ok(result);
    }
    let mut measurements = Vec::new();
    for reading in raw.measurements {
        let key: String = sqlx::query_scalar(
            "SELECT s.key FROM push_mappings m JOIN sensors s ON (s.tenant_id,s.device_id,s.id)=(m.tenant_id,m.device_id,m.sensor_id) WHERE m.tenant_id=$1 AND m.device_id=$2 AND m.external_key=$3 AND s.unit=$4",
        )
        .bind(identity.tenant_id)
        .bind(identity.device_id)
        .bind(reading.field)
        .bind(&reading.unit)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "unknown_mapping_or_unit"))?;
        measurements.push(Reading {
            key,
            value: reading.value,
            unit: reading.unit,
        });
    }
    let event = PushEvent {
        schema_version: 1,
        message_id: raw.message_id,
        observed_at: raw.observed_at,
        measurements,
    };
    event
        .validate(chrono::Utc::now())
        .map_err(|code| ApiError(StatusCode::UNPROCESSABLE_ENTITY, code))?;
    persist(tx, identity, event, payload).await
}

async fn persist(
    mut tx: Transaction<'_, Postgres>,
    identity: SourceIdentity,
    event: PushEvent,
    payload: serde_json::Value,
) -> Result<Json<serde_json::Value>, ApiError> {
    // Validate ALL keys and units before writing any readings.
    let mut sensors = Vec::new();
    for m in &event.measurements {
        let id = sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM sensors WHERE tenant_id=$1 AND device_id=$2 AND key=$3 AND unit=$4 AND formula IS NULL",
        )
        .bind(identity.tenant_id)
        .bind(identity.device_id)
        .bind(&m.key)
        .bind(&m.unit)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            "unknown_sensor_or_unit",
        ))?;
        sensors.push(id);
    }
    let event_id = Uuid::new_v4();
    sqlx::query("INSERT INTO ingestion_events(id,tenant_id,device_id,message_id,payload,status) VALUES($1,$2,$3,$4,$5,'processed')")
        .bind(event_id).bind(identity.tenant_id).bind(identity.device_id).bind(&event.message_id).bind(payload).execute(&mut *tx).await?;
    for (m, sensor) in event.measurements.iter().zip(sensors) {
        sqlx::query("INSERT INTO measurements(tenant_id,device_id,sensor_id,event_id,observed_at,value_number) VALUES($1,$2,$3,$4,$5,$6)")
            .bind(identity.tenant_id).bind(identity.device_id).bind(sensor).bind(event_id).bind(event.observed_at).bind(m.value).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO device_latest_values(tenant_id,device_id,sensor_id,observed_at,value_number) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,sensor_id) DO UPDATE SET observed_at=excluded.observed_at,value_number=excluded.value_number,received_at=excluded.received_at WHERE excluded.observed_at>device_latest_values.observed_at")
            .bind(identity.tenant_id).bind(identity.device_id).bind(sensor).bind(event.observed_at).bind(m.value).execute(&mut *tx).await?;
    }
    sqlx::query("SELECT calculate_channels($1,$2,$3)")
        .bind(identity.tenant_id).bind(identity.device_id).bind(event_id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(
        serde_json::json!({"event_id":event_id,"status":"processed","duplicate":false}),
    ))
}
async fn latest(
    State(db): State<PgPool>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, ApiError> {
    let identity = authenticate(&db, &headers).await?;
    let mut tx = tenant_tx(&db, identity.tenant_id).await?;
    let rows=sqlx::query("SELECT s.key,s.digital,CASE WHEN s.digital THEN '' ELSE s.unit END AS unit,channel_value(l.value_number,s.digital) AS value_number,l.observed_at,l.received_at FROM sensors s JOIN device_latest_values l ON (l.tenant_id,l.sensor_id)=(s.tenant_id,s.id) WHERE s.tenant_id=$1 AND s.device_id=$2 ORDER BY s.key LIMIT 128")
        .bind(identity.tenant_id).bind(identity.device_id).fetch_all(&mut *tx).await?;
    let values:Vec<_>=rows.iter().map(|r|serde_json::json!({"digital":r.get::<bool,_>("digital"),"key":r.get::<String,_>("key"),"unit":r.get::<String,_>("unit"),"value":r.get::<f64,_>("value_number"),"observed_at":r.get::<chrono::DateTime<chrono::Utc>,_>("observed_at"),"received_at":r.get::<chrono::DateTime<chrono::Utc>,_>("received_at"),"quality":"unknown"})).collect();
    tx.commit().await?;
    Ok(Json(
        serde_json::json!({"tenant_id":identity.tenant_id,"device_id":identity.device_id,"measurements":values}),
    ))
}

async fn no_store(
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let mut response = next.run(request).await;
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        "no-store".parse().unwrap(),
    );
    response
}
