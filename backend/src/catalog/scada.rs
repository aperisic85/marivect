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
        .route("/api/v1/tenants/{tenant}/devices/{device}/diagram", get(read).put(save).layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024)))
        .route("/api/v1/tenants/{tenant}/diagram-library", get(library).post(snapshot))
        .route("/api/v1/tenants/{tenant}/diagram-library/{id}", get(load_template).delete(remove_template))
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
    x: f64,
    y: f64,
    width: f64,
    #[serde(default = "one")]
    height: f64,
    #[serde(default)]
    angle: i16,
    #[serde(default)]
    group: String,
    #[serde(default)]
    flow: String,
    #[serde(default)]
    drive: String,
    #[serde(default)]
    threshold: f64,
    #[serde(default)]
    invert: bool,
    #[serde(default = "one")]
    cycle: f64,
    #[serde(default)]
    image: String,
    #[serde(default)]
    bands: Vec<Band>,
    source: Option<u16>,
    min: f64,
    max: f64,
}

fn one() -> f64 { 1.0 }

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Band {
    from: f64,
    color: String,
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
    let backgrounds = nodes.iter().filter(|n| n.kind == "background").count();
    if backgrounds > 1 || nodes.len() > 40 || ids.len() != nodes.len() || nodes.iter().any(|n| {
        !matches!(n.kind.as_str(), "solar" | "battery" | "lamp" | "beacon" | "switch" | "gauge" | "status" | "value"
            | "charger" | "inverter" | "generator" | "radio" | "logger" | "pump" | "fuse"
            | "thermometer" | "level" | "image" | "background" | "text" | "junction" | "horizontal" | "vertical")
            || n.off_color.as_deref().is_some_and(|c| !super::valid_color(c))
            || n.on_color.as_deref().is_some_and(|c| !super::valid_color(c))
            || (matches!(n.kind.as_str(), "background" | "text" | "junction" | "horizontal" | "vertical") && !n.key.is_empty())
            || n.label.chars().count() > 48 || n.label.chars().any(char::is_control)
            || (!n.key.is_empty() && !keys.contains(&n.key))
            || (!n.extra.is_empty() && (n.key.is_empty() || !matches!(n.kind.as_str(), "battery" | "solar" | "lamp" | "beacon" | "switch"
                | "charger" | "inverter" | "generator" | "radio" | "logger" | "pump" | "fuse")))
            || n.extra.len() > 2
            || n.extra.iter().enumerate().any(|(i,k)| k == &n.key || !keys.contains(k) || n.extra[..i].contains(k))
            || n.min >= n.max
            || n.source.is_some_and(|s| s==n.id || !ids.contains(&s))
            || !(0.25..=5.0).contains(&n.width) || !(0.25..=8.0).contains(&n.height)
            || n.x < 0.0 || n.y < 0.0 || n.x+n.width > 5.00001 || n.y+n.height > 8.00001
            || !(-180..=180).contains(&n.angle) || n.group.chars().count()>32
            || !(0.5..=60.0).contains(&n.cycle)
            || n.threshold < 0.0
            || (!n.drive.is_empty() && (!keys.contains(&n.drive) ||
                !matches!(n.kind.as_str(), "lamp" | "beacon" | "battery" | "solar" | "pump" | "generator")))
            || (!n.flow.is_empty() && !keys.contains(&n.flow))
            || n.bands.len()>6 || n.bands.iter().any(|b| !super::valid_color(&b.color))
            || n.bands.windows(2).any(|w| w[0].from>=w[1].from)
            || (matches!(n.kind.as_str(),"image" | "background") != !n.image.is_empty())
            || (!n.image.is_empty() && !(n.image.starts_with("data:image/png;base64,iVBORw0KGgo")
                || n.image.starts_with("data:image/webp;base64,UklGR")))
    }) {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_diagram"));
    }
    sqlx::query("INSERT INTO scada_diagrams(tenant_id,device_id,nodes) VALUES($1,$2,$3)
        ON CONFLICT(tenant_id,device_id) DO UPDATE SET nodes=EXCLUDED.nodes")
        .bind(tenant).bind(device).bind(sqlx::types::Json(nodes)).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn library(State(db): State<PgPool>, headers: HeaderMap, Path(tenant): Path<Uuid>)
    -> Result<Json<Vec<Template>>, ApiError> {
    if auth::access(&db,&headers,tenant).await?.role != "tenant_admin" {
        return Err(ApiError(StatusCode::FORBIDDEN,"admin_required"));
    }
    let mut tx=tenant_tx(&db,tenant).await?;
    let rows=sqlx::query_as("SELECT id,name FROM diagram_templates WHERE tenant_id=$1 ORDER BY name")
        .bind(tenant).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
struct Snapshot { device: Uuid, name: String }

async fn snapshot(State(db): State<PgPool>, headers: HeaderMap, Path(tenant): Path<Uuid>,
                  Json(input): Json<Snapshot>) -> Result<StatusCode, ApiError> {
    registry::admin(&db,&headers,tenant).await?;
    let name=input.name.trim();
    if name.is_empty() || name.chars().count()>100 {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY,"invalid_diagram"));
    }
    let mut tx=tenant_tx(&db,tenant).await?;
    let result=sqlx::query("INSERT INTO diagram_templates(tenant_id,name,nodes)
        SELECT tenant_id,$3,nodes FROM scada_diagrams WHERE tenant_id=$1 AND device_id=$2
        AND jsonb_array_length(nodes)>0 ON CONFLICT(tenant_id,name) DO NOTHING")
        .bind(tenant).bind(input.device).bind(name).execute(&mut *tx).await?;
    if result.rows_affected()==0 {
        return Err(ApiError(StatusCode::CONFLICT,"diagram_name"));
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn load_template(State(db): State<PgPool>, headers: HeaderMap, Path((tenant,id)): Path<(Uuid,Uuid)>)
    -> Result<Json<serde_json::Value>, ApiError> {
    if auth::access(&db,&headers,tenant).await?.role != "tenant_admin" {
        return Err(ApiError(StatusCode::FORBIDDEN,"admin_required"));
    }
    let mut tx=tenant_tx(&db,tenant).await?;
    let nodes=sqlx::query_scalar("SELECT nodes FROM diagram_templates WHERE tenant_id=$1 AND id=$2")
        .bind(tenant).bind(id).fetch_optional(&mut *tx).await?
        .ok_or(ApiError(StatusCode::NOT_FOUND,"invalid_diagram"))?;
    tx.commit().await?;
    Ok(Json(nodes))
}

async fn remove_template(State(db): State<PgPool>, headers: HeaderMap, Path((tenant,id)): Path<(Uuid,Uuid)>)
    -> Result<StatusCode, ApiError> {
    registry::admin(&db,&headers,tenant).await?;
    let mut tx=tenant_tx(&db,tenant).await?;
    sqlx::query("DELETE FROM diagram_templates WHERE tenant_id=$1 AND id=$2")
        .bind(tenant).bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
