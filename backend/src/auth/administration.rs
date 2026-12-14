use super::{cookie_token, csrf, email, password_hash, session, PASSWORD_WORK};
use crate::{hash, registry, ApiError};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::get,
    Json, Router,
};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

pub(super) fn routes() -> Router<PgPool> {
    Router::new()
        .route("/api/v1/admin/organizations", get(organizations).post(create_admin))
        .route("/api/v1/tenants/{tenant}/members", get(members).post(create_member))
}

pub(super) async fn platform(db: &PgPool, headers: &HeaderMap) -> Result<bool, ApiError> {
    Ok(sqlx::query_scalar("SELECT platform_access($1)")
        .bind(hash(&cookie_token(headers)?)).fetch_one(db).await?)
}

#[derive(Serialize, sqlx::FromRow)]
struct Organization {
    id: Uuid,
    name: String,
    admins: Vec<String>,
    members: i64,
}

async fn organizations(State(db): State<PgPool>, headers: HeaderMap)
    -> Result<Json<Vec<Organization>>, ApiError> {
    session(&db, &headers).await?;
    if !platform(&db, &headers).await? {
        return Err(ApiError(StatusCode::FORBIDDEN, "admin_required"));
    }
    Ok(Json(sqlx::query_as("SELECT * FROM platform_directory($1)")
        .bind(hash(&cookie_token(&headers)?)).fetch_all(&db).await?))
}

#[derive(Serialize, sqlx::FromRow)]
struct Member {
    email: String,
    role: String,
}

async fn members(State(db): State<PgPool>, headers: HeaderMap, Path(id): Path<Uuid>)
    -> Result<Json<Vec<Member>>, ApiError> {
    if super::access(&db, &headers, id).await?.role != "tenant_admin" {
        return Err(ApiError(StatusCode::FORBIDDEN, "admin_required"));
    }
    Ok(Json(sqlx::query_as("SELECT * FROM member_directory($1,$2)")
        .bind(hash(&cookie_token(&headers)?)).bind(id).fetch_all(&db).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AdminInput {
    tenant: Option<Uuid>,
    organization: Option<String>,
    email: String,
    password: Option<String>,
    existing: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MemberInput {
    email: String,
    password: String,
    role: String,
}

fn invalid() -> ApiError {
    ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_account")
}

async fn create_admin(State(db): State<PgPool>, headers: HeaderMap, Json(input): Json<AdminInput>)
    -> Result<StatusCode, ApiError> {
    csrf(&headers, &session(&db, &headers).await?)?;
    if !platform(&db, &headers).await? {
        return Err(ApiError(StatusCode::FORBIDDEN, "admin_required"));
    }
    let org = input.organization.as_deref().map(str::trim);
    if input.tenant.is_some() == org.is_some() || org.is_some_and(|s| !registry::valid_name(s))
        || input.existing == input.password.is_some() {
        return Err(invalid());
    }
    provision(&db, &headers, input.tenant.unwrap_or_else(Uuid::new_v4), org,
              input.email, input.password, "tenant_admin").await
}

async fn create_member(State(db): State<PgPool>, headers: HeaderMap, Path(id): Path<Uuid>,
                       Json(input): Json<MemberInput>) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, id).await?;
    if !matches!(input.role.as_str(), "operator" | "viewer") {
        return Err(invalid());
    }
    provision(&db, &headers, id, None, input.email, Some(input.password), &input.role).await
}

async fn provision(db: &PgPool, headers: &HeaderMap, tenant: Uuid, org: Option<&str>,
                   address: String, password: Option<String>, role: &str) -> Result<StatusCode, ApiError> {
    let address = email(&address).ok_or_else(invalid)?;
    let (local, domain) = address.split_once('@').ok_or_else(invalid)?;
    if local.is_empty() || domain.is_empty() || domain.contains('@') {
        return Err(invalid());
    }
    let encoded = if let Some(password) = password {
        if password.chars().count() < 12 || password.len() > 1024 {
            return Err(invalid());
        }
        let permit = PASSWORD_WORK.try_acquire()
            .map_err(|_| ApiError(StatusCode::TOO_MANY_REQUESTS, "try_later"))?;
        let digest = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            password_hash(&password)
        }).await.map_err(|_| ApiError(StatusCode::INTERNAL_SERVER_ERROR, "internal_error"))?
            .map_err(|_| ApiError(StatusCode::INTERNAL_SERVER_ERROR, "internal_error"))?;
        Some(digest)
    } else {
        None
    };
    let mut tx = db.begin().await?;
    let result: String = sqlx::query_scalar("SELECT provision_member($1,$2,$3,$4,$5,$6)")
        .bind(hash(&cookie_token(headers)?)).bind(tenant).bind(org).bind(address)
        .bind(encoded).bind(role).fetch_one(&mut *tx).await?;
    let code = match result.as_str() {
        "ok" => {
            tx.commit().await?;
            return Ok(StatusCode::NO_CONTENT);
        }
        "admin_required" => return Err(ApiError(StatusCode::FORBIDDEN, "admin_required")),
        "organization_exists" => "organization_exists",
        "organization_missing" => "organization_missing",
        "already_member" => "already_member",
        "admin_missing" => "admin_missing",
        "email_unavailable" => "email_unavailable",
        _ => return Err(invalid()),
    };
    Err(ApiError(StatusCode::CONFLICT, code))
}
