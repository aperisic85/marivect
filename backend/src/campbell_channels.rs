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
    name: String,
    unit: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    table: String,
    fields: Vec<Field>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Mapping {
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
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let rows: Vec<Mapping> = sqlx::query_as(
        "SELECT m.table_name,m.field_name,m.sensor_id,s.key,s.unit FROM campbell_mappings m JOIN sensors s ON (s.tenant_id,s.device_id,s.id)=(m.tenant_id,m.device_id,m.sensor_id) WHERE m.tenant_id=$1 AND m.device_id=$2 ORDER BY m.table_name,m.field_name",
    )
    .bind(tenant)
    .bind(device)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(serde_json::json!({"mappings":rows})))
}

async fn import(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(input): Json<Input>,
) -> Result<Json<serde_json::Value>, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    let mut names = HashSet::new();
    if crate::campbell::query(&input.table, None).is_err()
        || input.fields.is_empty()
        || input.fields.len() > 128
        || !input.fields.iter().all(|f| {
            registry::valid_name(&f.name)
                && f.unit.len() <= 32
                && !f.unit.chars().any(char::is_control)
                && names.insert(&f.name)
        })
    {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_sensor"));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    communication::lock_device(&mut tx, tenant, device).await?;
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM campbell_tables WHERE tenant_id=$1 AND device_id=$2 AND table_name=$3)",
    )
    .bind(tenant)
    .bind(device)
    .bind(&input.table)
    .fetch_one(&mut *tx)
    .await?;
    if !exists {
        return Err(ApiError(StatusCode::NOT_FOUND, "campbell_table_not_found"));
    }
    let mut count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM sensors WHERE tenant_id=$1 AND device_id=$2",
    )
    .bind(tenant)
    .bind(device)
    .fetch_one(&mut *tx)
    .await?;
    let mut created = 0;
    for field in input.fields {
        let key = sensor_key(&input.table, &field.name);
        let existing: Option<(Uuid, String)> = sqlx::query_as(
            "SELECT id,unit FROM sensors WHERE tenant_id=$1 AND device_id=$2 AND key=$3",
        )
        .bind(tenant)
        .bind(device)
        .bind(&key)
        .fetch_optional(&mut *tx)
        .await?;
        let sensor = if let Some((id, unit)) = existing {
            if unit != field.unit {
                return Err(ApiError(StatusCode::CONFLICT, "campbell_unit_conflict"));
            }
            id
        } else {
            if count >= 128 {
                return Err(ApiError(StatusCode::CONFLICT, "sensor_limit"));
            }
            let id = Uuid::new_v4();
            sqlx::query(
                "INSERT INTO sensors(id,tenant_id,device_id,key,unit,label) VALUES($1,$2,$3,$4,$5,$6)",
            )
            .bind(id)
            .bind(tenant)
            .bind(device)
            .bind(key)
            .bind(&field.unit)
            .bind(&field.name)
            .execute(&mut *tx)
            .await?;
            count += 1;
            created += 1;
            id
        };
        sqlx::query(
            "INSERT INTO campbell_mappings(tenant_id,device_id,table_name,field_name,sensor_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,device_id,table_name,field_name) DO NOTHING",
        )
        .bind(tenant)
        .bind(device)
        .bind(&input.table)
        .bind(field.name)
        .bind(sensor)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(Json(serde_json::json!({"created":created})))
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
