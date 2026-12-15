use crate::{auth, registry, tenant_tx, ApiError};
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

pub(super) fn routes() -> Router<PgPool> {
    Router::new()
        .route("/api/v1/tenants/{tenant}/devices/{device}/diagram", get(read).put(save))
        .route("/api/v1/tenants/{tenant}/diagrams", get(templates))
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Node {
    id: u16,
    kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    off_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    on_color: Option<String>,
    label: String,
    key: String,
    #[serde(default)]
    extra: Vec<String>,
    x: u8,
    y: u8,
    width: u8,
    source: Option<u16>,
    min: f64,
    max: f64,
}

async fn read(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
) -> Result<Json<serde_json::Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let nodes: Option<serde_json::Value> = sqlx::query_scalar(
        "SELECT nodes FROM scada_diagrams WHERE tenant_id=$1 AND device_id=$2",
    )
    .bind(tenant).bind(device).fetch_optional(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(nodes.unwrap_or_else(|| serde_json::json!([]))))
}

#[derive(Serialize, sqlx::FromRow)]
struct Template {
    id: Uuid,
    name: String,
}

async fn templates(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
) -> Result<Json<Vec<Template>>, ApiError> {
    if auth::access(&db, &headers, tenant).await?.role != "tenant_admin" {
        return Err(ApiError(StatusCode::FORBIDDEN, "admin_required"));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let rows = sqlx::query_as(
        "SELECT d.id,d.name FROM devices d JOIN scada_diagrams g
         ON (g.tenant_id,g.device_id)=(d.tenant_id,d.id)
         WHERE d.tenant_id=$1 AND jsonb_array_length(g.nodes)>0 ORDER BY d.name,d.id",
    )
    .bind(tenant).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

async fn save(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(nodes): Json<Vec<Node>>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM devices WHERE tenant_id=$1 AND id=$2)",
    ).bind(tenant).bind(device).fetch_one(&mut *tx).await?;
    if !exists {
        return Err(ApiError(StatusCode::NOT_FOUND, "device_not_found"));
    }
    let keys: Vec<String> = sqlx::query_scalar(
        "SELECT key FROM sensors WHERE tenant_id=$1 AND device_id=$2",
    )
    .bind(tenant).bind(device).fetch_all(&mut *tx).await?;
    let ids: HashSet<u16> = nodes.iter().map(|n| n.id).collect();
    let mut cells = HashSet::new();
    if nodes.len() > 40 || ids.len() != nodes.len() || nodes.iter().any(|n| {
        !matches!(n.kind.as_str(), "solar" | "battery" | "lamp" | "switch" | "gauge" | "status" | "value"
            | "charger" | "inverter" | "generator" | "radio" | "logger" | "pump" | "fuse"
            | "thermometer" | "level" | "text" | "junction" | "horizontal" | "vertical")
            || n.off_color.as_deref().is_some_and(|c| !super::valid_color(c))
            || n.on_color.as_deref().is_some_and(|c| !super::valid_color(c))
            || (matches!(n.kind.as_str(), "text" | "junction" | "horizontal" | "vertical") && !n.key.is_empty())
            || n.label.chars().count() > 48 || n.label.chars().any(char::is_control)
            || (!n.key.is_empty() && !keys.contains(&n.key))
            || (!n.extra.is_empty() && (n.key.is_empty() || !matches!(n.kind.as_str(), "battery" | "solar" | "lamp" | "switch"
                | "charger" | "inverter" | "generator" | "radio" | "logger" | "pump" | "fuse")))
            || n.extra.len() > 2
            || n.extra.iter().enumerate().any(|(i,k)| k == &n.key || !keys.contains(k) || n.extra[..i].contains(k))
            || n.min >= n.max
            || n.source.is_some_and(|s| s==n.id || !ids.contains(&s))
            || !(1..=2).contains(&n.width) || n.x > 5-n.width || n.y >= 8
            || (n.x..n.x+n.width).any(|x| !cells.insert((x,n.y)))
    }) {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_diagram"));
    }
    sqlx::query("INSERT INTO scada_diagrams(tenant_id,device_id,nodes) VALUES($1,$2,$3)
        ON CONFLICT(tenant_id,device_id) DO UPDATE SET nodes=EXCLUDED.nodes")
        .bind(tenant).bind(device).bind(sqlx::types::Json(nodes)).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
