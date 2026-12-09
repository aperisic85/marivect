use crate::{auth, tenant_tx, ApiError};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, put},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

pub fn routes() -> Router<PgPool> {
    Router::new()
        .route("/api/v1/tenants/{tenant}/sites", get(list).post(create))
        .route(
            "/api/v1/tenants/{tenant}/sites/{site}",
            put(update).delete(remove),
        )
        .route(
            "/api/v1/tenants/{tenant}/devices/{device}",
            put(device_update),
        )
}

pub(crate) async fn admin(db: &PgPool, headers: &HeaderMap, tenant: Uuid) -> Result<(), ApiError> {
    let session = auth::session(db, headers).await?;
    auth::csrf(headers, &session)?;
    if auth::access(db, headers, tenant).await?.role != "tenant_admin" {
        return Err(ApiError(StatusCode::FORBIDDEN, "admin_required"));
    }
    Ok(())
}

#[derive(Serialize, sqlx::FromRow)]
struct Site {
    id: Uuid,
    name: String,
    description: String,
    latitude: Option<f64>,
    longitude: Option<f64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SiteInput {
    name: String,
    #[serde(default)]
    description: String,
    latitude: Option<f64>,
    longitude: Option<f64>,
}

pub(crate) fn valid_name(s: &str) -> bool {
    !s.trim().is_empty() && s.len() <= 120 && !s.chars().any(char::is_control)
}

impl SiteInput {
    fn validate(&self) -> Result<(), ApiError> {
        let coords = match (self.latitude, self.longitude) {
            (None, None) => true,
            (Some(a), Some(b)) => (-90.0..=90.0).contains(&a) && (-180.0..=180.0).contains(&b),
            _ => false,
        };
        if !valid_name(&self.name) || self.description.len() > 2000 || !coords {
            return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_site"));
        }
        Ok(())
    }
}

async fn list(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
) -> Result<Json<serde_json::Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let sites: Vec<Site> = sqlx::query_as(
        "SELECT id,name,description,latitude,longitude FROM sites WHERE tenant_id=$1 ORDER BY name,id",
    )
    .bind(tenant)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(serde_json::json!({"sites":sites})))
}

async fn create(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
    Json(input): Json<SiteInput>,
) -> Result<(StatusCode, Json<Site>), ApiError> {
    admin(&db, &headers, tenant).await?;
    input.validate()?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let site = sqlx::query_as(
        "INSERT INTO sites(id,tenant_id,name,description,latitude,longitude) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,name,description,latitude,longitude",
    )
    .bind(Uuid::new_v4())
    .bind(tenant)
    .bind(input.name.trim())
    .bind(input.description.trim())
    .bind(input.latitude)
    .bind(input.longitude)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(site)))
}

async fn update(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, site)): Path<(Uuid, Uuid)>,
    Json(input): Json<SiteInput>,
) -> Result<Json<Site>, ApiError> {
    admin(&db, &headers, tenant).await?;
    input.validate()?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let result = sqlx::query_as(
        "UPDATE sites SET name=$3,description=$4,latitude=$5,longitude=$6 WHERE tenant_id=$1 AND id=$2 RETURNING id,name,description,latitude,longitude",
    )
    .bind(tenant)
    .bind(site)
    .bind(input.name.trim())
    .bind(input.description.trim())
    .bind(input.latitude)
    .bind(input.longitude)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ApiError(StatusCode::NOT_FOUND, "site_not_found"))?;
    tx.commit().await?;
    Ok(Json(result))
}

fn foreign_key_error(error: sqlx::Error, code: &'static str) -> ApiError {
    if error
        .as_database_error()
        .is_some_and(|e| e.is_foreign_key_violation())
    {
        ApiError(StatusCode::CONFLICT, code)
    } else {
        error.into()
    }
}

async fn remove(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, site)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    admin(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let result = sqlx::query("DELETE FROM sites WHERE tenant_id=$1 AND id=$2")
        .bind(tenant)
        .bind(site)
        .execute(&mut *tx)
        .await
        .map_err(|e| foreign_key_error(e, "site_in_use"))?;
    if result.rows_affected() == 0 {
        return Err(ApiError(StatusCode::NOT_FOUND, "site_not_found"));
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeviceInput {
    name: String,
    site_id: Option<Uuid>,
    manufacturer: Option<String>,
    model: Option<String>,
    serial_number: Option<String>,
}

fn optional_text(s: Option<String>) -> Result<Option<String>, ApiError> {
    match s {
        Some(s) if s.len() > 120 || s.chars().any(char::is_control) => {
            Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_device"))
        }
        Some(s) if !s.trim().is_empty() => Ok(Some(s.trim().to_owned())),
        _ => Ok(None),
    }
}

async fn check_site(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    site: Option<Uuid>,
) -> Result<(), ApiError> {
    if let Some(site) = site {
        let exists: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sites WHERE tenant_id=$1 AND id=$2)")
                .bind(tenant)
                .bind(site)
                .fetch_one(&mut **tx)
                .await?;
        if !exists {
            return Err(ApiError(StatusCode::NOT_FOUND, "site_not_found"));
        }
    }
    Ok(())
}

async fn device_update(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(input): Json<DeviceInput>,
) -> Result<StatusCode, ApiError> {
    admin(&db, &headers, tenant).await?;
    if !valid_name(&input.name) {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_device"));
    }
    let manufacturer = optional_text(input.manufacturer)?;
    let model = optional_text(input.model)?;
    let serial = optional_text(input.serial_number)?;
    let mut tx = tenant_tx(&db, tenant).await?;
    check_site(&mut tx, tenant, input.site_id).await?;
    let result = sqlx::query(
        "UPDATE devices SET name=$3,site_id=$4,manufacturer=$5,model=$6,serial_number=$7 WHERE tenant_id=$1 AND id=$2",
    )
    .bind(tenant)
    .bind(device)
    .bind(input.name.trim())
    .bind(input.site_id)
    .bind(manufacturer)
    .bind(model)
    .bind(serial)
    .execute(&mut *tx)
    .await
    .map_err(|e| foreign_key_error(e, "site_not_found"))?;
    if result.rows_affected() == 0 {
        return Err(ApiError(StatusCode::NOT_FOUND, "device_not_found"));
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_coordinate_pair() {
        let mut site = SiteInput {
            name: "Split".into(),
            description: String::new(),
            latitude: Some(43.5),
            longitude: None,
        };
        assert!(site.validate().is_err());
        site.longitude = Some(16.4);
        assert!(site.validate().is_ok());
        site.latitude = Some(91.0);
        assert!(site.validate().is_err());
    }
}
