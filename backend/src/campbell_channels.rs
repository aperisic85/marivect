//! Explicit import of discovered Campbell fields into device channels.
use crate::{auth, communication, hash, registry, tenant_tx, ApiError};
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

pub fn routes() -> Router<PgPool> {
    Router::new().route(
        "/api/v1/tenants/{tenant}/devices/{device}/campbell/mappings",
        get(list).post(import),
    )
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Field {
    alarm_priority: Option<i16>,
    digital: Option<bool>,
    key: Option<String>,
    label: Option<String>,
    name: String,
    unit: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Input {
    table: String,
    fields: Vec<Field>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Mapping {
    alarm_priority: i16,
    digital: bool,
    table_name: String,
    field_name: String,
    sensor_id: Uuid,
    key: String,
    unit: String,
}

fn sensor_key(table: &str, field: &str) -> String {
    let digest = hash(&format!("{table}:{field}"));
    format!("cb_{}", &digest[..32])
}

async fn list(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let member = auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let rows: Vec<Mapping> = sqlx::query_as(
        "SELECT m.table_name,m.field_name,m.sensor_id,s.key,s.unit,s.digital,s.alarm_priority FROM campbell_mappings m JOIN sensors s ON (s.tenant_id,s.device_id,s.id)=(m.tenant_id,m.device_id,m.sensor_id) WHERE m.tenant_id=$1 AND m.device_id=$2 ORDER BY m.table_name,m.field_name",
    )
    .bind(tenant)
    .bind(device)
    .fetch_all(&mut *tx)
    .await?;
    let templates: Vec<serde_json::Value> = if member.role == "tenant_admin" {
        sqlx::query_scalar("SELECT jsonb_build_object('name',name,'config',config) FROM campbell_templates WHERE tenant_id=$1 ORDER BY name")
            .bind(tenant).fetch_all(&mut *tx).await?
    } else { Vec::new() };
    tx.commit().await?;
    Ok(Json(serde_json::json!({"mappings":rows,"templates":templates})))
}

async fn import(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(input): Json<Input>,
) -> Result<Json<serde_json::Value>, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    communication::lock_device(&mut tx, tenant, device).await?;
    let created = apply(&mut tx, tenant, device, input).await?;
    tx.commit().await?;
    Ok(Json(serde_json::json!({"created":created})))
}

pub(crate) async fn apply(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tenant: Uuid,
    device: Uuid,
    input: Input,
) -> Result<usize, ApiError> {
    let mut names = HashSet::new();
    if crate::campbell::query(&input.table, None).is_err()
        || input.fields.is_empty()
        || input.fields.len() > 128
        || !input.fields.iter().all(|f| {
            registry::valid_name(&f.name) && f.alarm_priority.is_none_or(|p| (0..=3).contains(&p))
                && f.unit.len() <= 32
                && !f.unit.chars().any(char::is_control)
                && f.key.as_ref().is_none_or(|k| !k.is_empty() && k.len() <= 64 && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'))
                && f.label.as_ref().is_none_or(|l| registry::valid_name(l))
                && names.insert(&f.name)
        })
    {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_sensor"));
    }
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM campbell_tables WHERE tenant_id=$1 AND device_id=$2 AND table_name=$3)",
    )
    .bind(tenant)
    .bind(device)
    .bind(&input.table)
    .fetch_one(&mut **tx)
    .await?;
    if !exists {
        return Err(ApiError(StatusCode::NOT_FOUND, "campbell_table_not_found"));
    }
    let mut count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM sensors WHERE tenant_id=$1 AND device_id=$2",
    )
    .bind(tenant)
    .bind(device)
    .fetch_one(&mut **tx)
    .await?;
    let mut created = 0;
    for field in input.fields {
        let key = field.key.unwrap_or_else(|| sensor_key(&input.table, &field.name));
        let existing: Option<(Uuid, String)> = sqlx::query_as(
            "SELECT id,unit FROM sensors WHERE tenant_id=$1 AND device_id=$2 AND key=$3 AND formula IS NULL",
        )
        .bind(tenant)
        .bind(device)
        .bind(&key)
        .fetch_optional(&mut **tx)
        .await?;
        let sensor = if let Some((id, unit)) = existing {
            if unit != field.unit && !field.digital.unwrap_or(false) {
                return Err(ApiError(StatusCode::CONFLICT, "campbell_unit_conflict"));
            }
            if let Some(digital) = field.digital {
                sqlx::query("UPDATE sensors SET digital=$4,alarm_priority=COALESCE($5,alarm_priority) WHERE tenant_id=$1 AND device_id=$2 AND id=$3")
                    .bind(tenant).bind(device).bind(id).bind(digital).bind(field.alarm_priority).execute(&mut **tx).await?;
            }
            id
        } else {
            if count >= 128 {
                return Err(ApiError(StatusCode::CONFLICT, "sensor_limit"));
            }
            let id = Uuid::new_v4();
            sqlx::query(
                "INSERT INTO sensors(id,tenant_id,device_id,key,unit,label,digital,alarm_priority) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
            )
            .bind(id)
            .bind(tenant)
            .bind(device)
            .bind(key)
            .bind(&field.unit)
            .bind(field.label.as_ref().unwrap_or(&field.name))
            .bind(field.digital.unwrap_or(false))
            .bind(field.alarm_priority.unwrap_or(2))
            .execute(&mut **tx)
            .await?;
            count += 1;
            created += 1;
            id
        };
        sqlx::query("DELETE FROM campbell_mappings WHERE tenant_id=$1 AND device_id=$2 AND table_name=$3 AND field_name=$4 AND sensor_id<>$5")
            .bind(tenant).bind(device).bind(&input.table).bind(&field.name).bind(sensor)
            .execute(&mut **tx).await?;
        sqlx::query(
            "INSERT INTO campbell_mappings(tenant_id,device_id,table_name,field_name,sensor_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,device_id,table_name,field_name) DO NOTHING",
        )
        .bind(tenant)
        .bind(device)
        .bind(&input.table)
        .bind(field.name)
        .bind(sensor)
        .execute(&mut **tx)
        .await.map_err(|e| if e.as_database_error().is_some_and(|db| db.is_unique_violation()) {
            ApiError(StatusCode::CONFLICT, "channel_in_use")
        } else { e.into() })?;
    }
    Ok(created)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_distinct_keys_per_table() {
        assert_eq!(sensor_key("A", "V"), sensor_key("A", "V"));
        assert_ne!(sensor_key("A", "V"), sensor_key("B", "V"));
        assert_eq!(sensor_key("A", "V").len(), 35);
    }
}
