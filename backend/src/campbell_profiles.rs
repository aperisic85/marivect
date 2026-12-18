//! Tenant-scoped Campbell configuration; no network requests from the API.
use crate::campbell_discovery::DiscoveryRequest;
use crate::{auth, campbell, campbell_http, communication, registry, tenant_tx, ApiError};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::get,
    Json, Router,
};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::collections::HashSet;
use std::process::Stdio;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

pub fn routes() -> Router<PgPool> {
    Router::new()
        .route(
            "/api/v1/tenants/{tenant}/devices/{device}/campbell",
            get(read).put(save).delete(remove).post(retry_pull),
        )
        .route(
            "/api/v1/tenants/{tenant}/devices/{device}/campbell/discover",
            axum::routing::post(discover),
        )
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
struct Table {
    table_name: String,
    interval_seconds: i32,
    initial_records: i32,
    selected: bool,
}

#[derive(Serialize, sqlx::FromRow)]
struct Profile {
    endpoint: String,
    clock_offset_minutes: i32,
    has_credentials: bool,
    timeout_seconds: i32,
    pull_enabled: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    endpoint: String,
    clock_offset_minutes: i32,
    auth: Credentials,
    timeout_seconds: i32,
    pull_enabled: bool,
    tables: Vec<Table>,
    #[serde(default)]
    channels: Vec<crate::campbell_channels::Input>,
    template_name: Option<String>,
}

impl Input {
    fn valid(&self) -> bool {
        let mut names = HashSet::new();
        campbell_http::parse_endpoint(&self.endpoint).is_some()
            && (-840..=840).contains(&self.clock_offset_minutes)
            && (1..=30).contains(&self.timeout_seconds)
            && self.channels.len() <= 32
            && self.template_name.as_ref().is_none_or(|n| registry::valid_name(n))
            && self.tables.len() <= 32
            && self.tables.iter().all(|t| {
                campbell::query(&t.table_name, None).is_ok()
                    && names.insert(&t.table_name)
                    && (10..=604800).contains(&t.interval_seconds)
                    && (1..=1000).contains(&t.initial_records)
            })
    }
}

async fn read(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
) -> Result<Json<serde_json::Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM devices WHERE tenant_id=$1 AND id=$2)")
            .bind(tenant)
            .bind(device)
            .fetch_one(&mut *tx)
            .await?;
    if !exists {
        return Err(ApiError(StatusCode::NOT_FOUND, "device_not_found"));
    }
    let profile: Option<Profile> = sqlx::query_as(
        "SELECT endpoint,clock_offset_minutes,secret IS NOT NULL AS has_credentials,timeout_seconds,pull_enabled FROM campbell_profiles WHERE tenant_id=$1 AND device_id=$2",
    )
    .bind(tenant)
    .bind(device)
    .fetch_optional(&mut *tx)
    .await?;
    let tables: Vec<Table> = sqlx::query_as(
        "SELECT table_name,interval_seconds,initial_records,selected FROM campbell_tables WHERE tenant_id=$1 AND device_id=$2 ORDER BY table_name",
    )
    .bind(tenant)
    .bind(device)
    .fetch_all(&mut *tx)
    .await?;
    let runs:Vec<serde_json::Value>=sqlx::query_scalar("SELECT jsonb_build_object('name',table_name,'status',pull_status,'time',last_pull,'detail',pull_detail,'attempt',attempted_at,'due',due_at,'running',lease IS NOT NULL AND due_at>now()) FROM campbell_tables WHERE tenant_id=$1 AND device_id=$2").bind(tenant).bind(device).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(
        serde_json::json!({"profile":profile,"tables":tables,"polling_implemented":true,"runs":runs}),
    ))
}

async fn save(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(input): Json<Input>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    if !input.valid() {
        return Err(ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_campbell_profile",
        ));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    communication::lock_device(&mut tx, tenant, device).await?;
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM devices WHERE tenant_id=$1 AND id=$2)")
            .bind(tenant)
            .bind(device)
            .fetch_one(&mut *tx)
            .await?;
    if !exists {
        return Err(ApiError(StatusCode::NOT_FOUND, "device_not_found"));
    }
    let req = resolve(
        &mut tx,
        tenant,
        device,
        input.endpoint,
        input.timeout_seconds,
        input.auth,
        None,
    )
    .await?;
    let blob = if req.username.is_empty() {
        None
    } else {
        Some(
            crate::secret::Vault::new(tenant, device, &req.endpoint)?
                .seal(&req.username, &req.password)?,
        )
    };
    sqlx::query("UPDATE campbell_tables t SET lease=NULL,due_at=now(),pull_detail=CASE WHEN p.endpoint=$3 THEN t.pull_detail END,attempted_at=CASE WHEN p.endpoint=$3 THEN t.attempted_at END,pull_cursor=CASE WHEN p.endpoint=$3 THEN t.pull_cursor END,pull_status=CASE WHEN p.endpoint=$3 THEN t.pull_status END,last_pull=CASE WHEN p.endpoint=$3 THEN t.last_pull END FROM campbell_profiles p WHERE t.tenant_id=$1 AND t.device_id=$2 AND p.tenant_id=$1 AND p.device_id=$2")
    .bind(tenant).bind(device).bind(&req.endpoint).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO campbell_profiles(tenant_id,device_id,endpoint,clock_offset_minutes,secret,timeout_seconds,pull_enabled) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(tenant_id,device_id) DO UPDATE SET endpoint=excluded.endpoint,clock_offset_minutes=excluded.clock_offset_minutes,secret=excluded.secret,timeout_seconds=excluded.timeout_seconds,pull_enabled=excluded.pull_enabled")
    .bind(tenant).bind(device).bind(req.endpoint).bind(input.clock_offset_minutes).bind(blob).bind(input.timeout_seconds).bind(input.pull_enabled).execute(&mut *tx).await?;
    let table_names: Vec<String> = input.tables.iter().map(|t| t.table_name.clone()).collect();
    sqlx::query("DELETE FROM campbell_tables WHERE tenant_id=$1 AND device_id=$2 AND NOT (table_name=ANY($3))")
        .bind(tenant)
        .bind(device)
        .bind(table_names)
        .execute(&mut *tx)
        .await?;
    for table in input.tables {
        sqlx::query(
            "INSERT INTO campbell_tables(tenant_id,device_id,table_name,interval_seconds,initial_records,selected) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,device_id,table_name) DO UPDATE SET interval_seconds=excluded.interval_seconds,initial_records=excluded.initial_records,selected=excluded.selected",
        )
        .bind(tenant)
        .bind(device)
        .bind(table.table_name)
        .bind(table.interval_seconds)
        .bind(table.initial_records)
        .bind(table.selected)
        .execute(&mut *tx)
        .await?;
    }
    for group in input.channels {
        crate::campbell_channels::apply(&mut tx, tenant, device, group).await?;
    }
    if let Some(name) = input.template_name {
        sqlx::query("INSERT INTO campbell_templates(tenant_id,name,config)
          SELECT p.tenant_id,$3,jsonb_build_object(
            'timeout_seconds',p.timeout_seconds,'clock_offset_minutes',p.clock_offset_minutes,
            'tables',COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'table_name',t.table_name,'interval_seconds',t.interval_seconds,
              'initial_records',t.initial_records,'selected',t.selected) ORDER BY t.table_name)
              FROM campbell_tables t WHERE t.tenant_id=$1 AND t.device_id=$2),'[]'::jsonb),
            'channels',COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'table',m.table_name,'name',m.field_name,'unit',s.unit,'digital',s.digital,'alarm_priority',s.alarm_priority,'key',s.key,'label',s.label)
              ORDER BY m.table_name,m.field_name)
              FROM campbell_mappings m JOIN sensors s ON (s.tenant_id,s.device_id,s.id)=(m.tenant_id,m.device_id,m.sensor_id)
              WHERE m.tenant_id=$1 AND m.device_id=$2),'[]'::jsonb))
          FROM campbell_profiles p WHERE p.tenant_id=$1 AND p.device_id=$2
          ON CONFLICT(tenant_id,name) DO UPDATE SET config=excluded.config")
          .bind(tenant).bind(device).bind(name.trim()).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    communication::lock_device(&mut tx, tenant, device).await?;
    sqlx::query("DELETE FROM campbell_profiles WHERE tenant_id=$1 AND device_id=$2")
        .bind(tenant)
        .bind(device)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

// The only outbound API request goes to a fixed internal service. No target URL is
// interpolated into the command, and device credentials are sent via stdin.
pub(crate) async fn relay(input: DiscoveryRequest) -> anyhow::Result<serde_json::Value> {
    let body = serde_json::to_vec(&input)?;
    let mut child = tokio::process::Command::new("curl")
        .args([
            "-q",
            "--noproxy",
            "*",
            "--silent",
            "--fail-with-body",
            "--max-time",
            "35",
            "--connect-timeout",
            "3",
            "--header",
            "Content-Type: application/json",
            "--data-binary",
            "@-",
            "http://campbell-discovery:8081/discover",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()?;
    let mut stdin = child.stdin.take().ok_or_else(|| anyhow::anyhow!("stdin"))?;
    stdin.write_all(&body).await?;
    stdin.shutdown().await?;
    drop(stdin);
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| anyhow::anyhow!("stdout"))?;
    let mut result = Vec::new();
    stdout.take(2097153).read_to_end(&mut result).await?;
    anyhow::ensure!(result.len() <= 2097152, "response too large");
    if !child.wait().await?.success() {
        let response = serde_json::from_slice::<serde_json::Value>(&result).unwrap_or_default();
        let reason = match response.pointer("/error/code").and_then(|v| v.as_str()) {
            Some("dns") => "DNS naziv nije razriješen u IPv4 adresu.",
            Some("blocked_ip") => "Odredišna IP adresa nije dopuštena.",
            Some("connect") => "Spajanje nije uspjelo. Provjeri adresu i port.",
            Some("http_status") => "HTTP greška uređaja. Provjeri prijavu i naziv tablice.",
            Some("timeout") => "Isteklo je vrijeme čekanja na uređaj.",
            Some("oversize") => "Odgovor uređaja prelazi 2 MiB.",
            Some("invalid_data") => "Neispravan Campbell DataQuery odgovor.",
            Some("discovery_busy") => "Servis je zauzet.",
            Some("campbell_unreachable") => "Prekinut dohvat s uređaja.",
            _ => "Provjeri servis campbell-discovery.",
        };
        anyhow::bail!(reason);
    }
    Ok(serde_json::from_slice(&result)?)
}

static DISCOVERY_SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);

#[derive(Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case", deny_unknown_fields)]
enum Credentials {
    Off,
    Saved,
    Replace { username: String, password: String },
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TestInput {
    endpoint: String,
    timeout_seconds: i32,
    auth: Credentials,
    table: Option<String>,
}
async fn resolve(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tenant: Uuid,
    device: Uuid,
    endpoint: String,
    timeout_seconds: i32,
    auth: Credentials,
    table: Option<String>,
) -> Result<DiscoveryRequest, ApiError> {
    let (username, password) = match auth {
        Credentials::Off => Default::default(),
        Credentials::Replace { username, password } if !username.trim().is_empty() => {
            (username, password)
        }
        Credentials::Replace { .. } => {
            return Err(ApiError(
                StatusCode::UNPROCESSABLE_ENTITY,
                "invalid_discovery",
            ))
        }
        Credentials::Saved => {
            let blob:Vec<u8>=sqlx::query_scalar("SELECT secret FROM campbell_profiles WHERE tenant_id=$1 AND device_id=$2 AND endpoint=$3 AND secret IS NOT NULL").bind(tenant).bind(device).bind(&endpoint).fetch_optional(&mut **tx).await?.ok_or(ApiError(StatusCode::CONFLICT,"credentials_missing"))?;
            crate::secret::Vault::new(tenant, device, &endpoint)?.open(blob)?
        }
    };
    let req = DiscoveryRequest {
        endpoint,
        timeout_seconds,
        username,
        password,
        table,
        pull: None,
    };
    if !req.valid() {
        return Err(ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_discovery",
        ));
    }
    Ok(req)
}
async fn discover(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(input): Json<TestInput>,
) -> Result<Json<serde_json::Value>, ApiError> {
    registry::admin(&db, &headers, tenant).await?;

    let mut tx = tenant_tx(&db, tenant).await?;
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM devices WHERE tenant_id=$1 AND id=$2)")
            .bind(tenant)
            .bind(device)
            .fetch_one(&mut *tx)
            .await?;
    let input = resolve(
        &mut tx,
        tenant,
        device,
        input.endpoint,
        input.timeout_seconds,
        input.auth,
        input.table,
    )
    .await?;
    tx.commit().await?;
    if !exists {
        return Err(ApiError(StatusCode::NOT_FOUND, "device_not_found"));
    }
    let _permit = DISCOVERY_SLOTS
        .try_acquire()
        .map_err(|_| ApiError(StatusCode::TOO_MANY_REQUESTS, "discovery_busy"))?;
    relay(input)
        .await
        .map(Json)
        .map_err(|_| ApiError(StatusCode::BAD_GATEWAY, "campbell_unreachable"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_ddns_and_rejects_duplicate_tables() {
        let mut input = Input {
            endpoint: "192.168.10.20:80".into(),
            clock_offset_minutes: 60,
            auth: Credentials::Off,
            timeout_seconds: 30,
            pull_enabled: false,
            tables: vec![],
            channels: vec![],
            template_name: None,
        };
        assert!(input.valid());
        input.endpoint = "sample.ddns.net:8010".into();
        assert!(input.valid());
        for _ in 0..2 {
            input.tables.push(Table {
                table_name: "Measurements_10min".into(),
                interval_seconds: 600,
                initial_records: 3,
                selected: true,
            });
        }
        assert!(!input.valid());
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RetryInput {
    resync_table: Option<String>,
}

async fn retry_pull(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(input): Json<RetryInput>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let result = sqlx::query(
        "UPDATE campbell_tables t SET due_at=now(), lease=NULL,
         pull_cursor=CASE WHEN $3::text IS NULL THEN t.pull_cursor END,
         pull_detail=CASE WHEN $3 IS NULL THEN t.pull_detail END,
         pull_status=CASE WHEN $3 IS NULL THEN t.pull_status END
         FROM campbell_profiles p WHERE t.tenant_id=$1 AND t.device_id=$2
         AND (p.tenant_id,p.device_id)=(t.tenant_id,t.device_id)
         AND ($3 IS NULL OR t.table_name=$3) AND p.pull_enabled AND t.selected AND (t.lease IS NULL OR t.due_at<=now())
         AND EXISTS (SELECT 1 FROM campbell_mappings m WHERE
         (m.tenant_id,m.device_id,m.table_name)=(t.tenant_id,t.device_id,t.table_name))",
    ).bind(tenant).bind(device).bind(input.resync_table).execute(&mut *tx).await?;
    if result.rows_affected()==0 {
        return Err(ApiError(StatusCode::CONFLICT, "pull_unavailable"));
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
