mod scada;
use crate::{auth, registry, tenant_tx, ApiError};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, put},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes() -> Router<PgPool> {
    Router::new()
        .merge(scada::routes())
        .route("/api/v1/tenants/{tenant}/display", get(display).put(save_display).patch(save_color))
        .route("/api/v1/tenants/{tenant}/display/channels", get(display_channels))
        .route("/api/v1/tenants/{tenant}/display/keys", get(display_keys))
        .route(
            "/api/v1/tenants/{tenant}/catalog",
            get(catalog).post(create_parameter),
        )
        .route(
            "/api/v1/tenants/{tenant}/devices/{device}/sensors",
            get(sensors).post(add_sensor),
        )
        .route(
            "/api/v1/tenants/{tenant}/devices/{device}/sensors/{sensor}",
            put(rename_sensor).delete(delete_sensor),
        )
}

#[derive(Serialize, sqlx::FromRow)]
struct Parameter {
    code: String,
    label: String,
    unit: String,
    builtin: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ParameterInput {
    code: String,
    label: String,
    unit: String,
}

fn valid_key(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn valid_unit(s: &str) -> bool {
    s.len() <= 32 && !s.chars().any(char::is_control)
}

fn conflict(e: sqlx::Error) -> ApiError {
    if e.as_database_error()
        .is_some_and(|e| e.is_unique_violation())
    {
        ApiError(StatusCode::CONFLICT, "duplicate_key")
    } else {
        e.into()
    }
}

async fn catalog(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
) -> Result<Json<serde_json::Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let parameters: Vec<Parameter> = sqlx::query_as(
        "SELECT code,label,unit,true AS builtin FROM measurement_parameters UNION ALL SELECT code,label,unit,false AS builtin FROM tenant_measurement_parameters WHERE tenant_id=$1 ORDER BY label,code",
    )
    .bind(tenant)
    .fetch_all(&mut *tx)
    .await?;
    let mut units: Vec<String> = parameters.iter().map(|p| p.unit.clone()).collect();
    units.extend(
        [
            "", "V", "mV", "A", "mA", "degC", "K", "%", "Pa", "hPa", "bar", "m/s", "km/h", "deg",
            "m", "cm", "mm", "s", "Hz", "W", "Wh", "Ah", "dB", "dBm", "kn",
        ]
        .map(str::to_owned),
    );
    units.sort();
    units.dedup();
    tx.commit().await?;
    Ok(Json(
        serde_json::json!({"parameters":parameters,"units":units}),
    ))
}

async fn create_parameter(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
    Json(input): Json<ParameterInput>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    if !valid_key(&input.code) || !registry::valid_name(&input.label) || !valid_unit(&input.unit) {
        return Err(ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_parameter",
        ));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let reserved: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM measurement_parameters WHERE code=$1)")
            .bind(&input.code)
            .fetch_one(&mut *tx)
            .await?;
    if reserved {
        return Err(ApiError(StatusCode::CONFLICT, "duplicate_key"));
    }
    sqlx::query(
        "INSERT INTO tenant_measurement_parameters(tenant_id,code,label,unit) VALUES($1,$2,$3,$4)",
    )
    .bind(tenant)
    .bind(input.code)
    .bind(input.label.trim())
    .bind(input.unit)
    .execute(&mut *tx)
    .await
    .map_err(conflict)?;
    tx.commit().await?;
    Ok(StatusCode::CREATED)
}

#[derive(Serialize, sqlx::FromRow)]
struct Sensor {
    formula: Option<serde_json::Value>,
    #[sqlx(default)]
    table_name: Option<String>,
    #[sqlx(default)]
    field_name: Option<String>,
    alarm_priority: i16,
    digital: bool,
    id: Uuid,
    key: String,
    unit: String,
    label: Option<String>,
}

async fn sensors(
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
    let rows: Vec<Sensor> = sqlx::query_as(
        "SELECT s.id,s.key,s.unit,s.formula,s.label,s.digital,s.alarm_priority,m.table_name,m.field_name
         FROM sensors s LEFT JOIN campbell_mappings m
           ON (m.tenant_id,m.device_id,m.sensor_id)=(s.tenant_id,s.device_id,s.id)
         WHERE s.tenant_id=$1 AND s.device_id=$2
         ORDER BY COALESCE(NULLIF(s.label,''),m.field_name,s.key),m.table_name,s.key",
    )
    .bind(tenant)
    .bind(device)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(serde_json::json!({"sensors":rows})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SensorInput {
    formula: Option<Formula>,
    alarm_priority: Option<i16>,
    #[serde(default)]
    digital: bool,
    key: String,
    label: String,
    unit: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Formula {
    left: String,
    op: String,
    right: Option<String>,
    constant: Option<f64>,
}

async fn add_sensor(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
    Json(input): Json<SensorInput>,
) -> Result<(StatusCode, Json<Sensor>), ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    if input.alarm_priority.is_some_and(|p| !(0..=3).contains(&p)) || !valid_key(&input.key) || !registry::valid_name(&input.label) || !valid_unit(&input.unit) {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_sensor"));
    }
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
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text || ':' || $2::uuid::text, 0))")
        .bind(tenant)
        .bind(device)
        .execute(&mut *tx)
        .await?;
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM sensors WHERE tenant_id=$1 AND device_id=$2")
            .bind(tenant)
            .bind(device)
            .fetch_one(&mut *tx)
            .await?;
    if count >= 128 {
        return Err(ApiError(StatusCode::CONFLICT, "sensor_limit"));
    }
    if let Some(f) = &input.formula {
        let arithmetic = matches!(f.op.as_str(), "+" | "-" | "*" | "/");
        let logical = matches!(f.op.as_str(), "<" | ">" | "<=" | ">=" | "and" | "or");
        let available: Vec<String> = sqlx::query_scalar(
            "SELECT key FROM sensors WHERE tenant_id=$1 AND device_id=$2",
        ).bind(tenant).bind(device).fetch_all(&mut *tx).await?;
        if !(arithmetic || logical) || logical != input.digital || (logical && !input.unit.is_empty())
            || !available.contains(&f.left) || f.right.is_some() == f.constant.is_some()
            || f.right.as_ref().is_some_and(|k| !available.contains(k))
            || f.constant.is_some_and(|v| !v.is_finite() || (f.op == "/" && v == 0.0))
        {
            return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_formula"));
        }
    }
    let sensor: Sensor = sqlx::query_as(
        "INSERT INTO sensors(id,tenant_id,device_id,key,unit,label,digital,alarm_priority,formula,calculation_order)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id,key,unit,label,digital,alarm_priority,formula",
    )
    .bind(Uuid::new_v4())
    .bind(tenant)
    .bind(device)
    .bind(input.key)
    .bind(input.unit)
    .bind(input.label.trim())
    .bind(input.digital)
    .bind(input.alarm_priority.unwrap_or(2))
    .bind(input.formula.as_ref().map(sqlx::types::Json))
    .bind(count as i32)
    .fetch_one(&mut *tx)
    .await
    .map_err(conflict)?;
    if let Some(f) = input.formula {
        sqlx::query("SELECT calculate_channels($1,$2,(
             SELECT m.event_id FROM measurements m JOIN sensors s
             ON (m.tenant_id,m.device_id,m.sensor_id)=(s.tenant_id,s.device_id,s.id)
             WHERE s.tenant_id=$1 AND s.device_id=$2 AND s.key=$3
             ORDER BY m.observed_at DESC,m.id DESC LIMIT 1),$4)")
            .bind(tenant).bind(device).bind(f.left).bind(sensor.id).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(sensor)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Rename {
    alarm_priority: Option<i16>,
    digital: Option<bool>,
    label: String,
}

async fn rename_sensor(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device, sensor)): Path<(Uuid, Uuid, Uuid)>,
    Json(input): Json<Rename>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    if !registry::valid_name(&input.label) || input.alarm_priority.is_some_and(|p| !(0..=3).contains(&p)) {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_sensor"));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let result =
        sqlx::query("UPDATE sensors SET label=$4,digital=COALESCE($5,digital),alarm_priority=COALESCE($6,alarm_priority) WHERE tenant_id=$1 AND device_id=$2 AND id=$3 AND (formula IS NULL OR digital=COALESCE($5,digital))")
            .bind(tenant)
            .bind(device)
            .bind(sensor)
            .bind(input.label.trim())
            .bind(input.digital)
            .bind(input.alarm_priority)
            .execute(&mut *tx)
            .await?;
    if result.rows_affected() == 0 {
        return Err(ApiError(StatusCode::NOT_FOUND, "sensor_not_found"));
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_channel_key_and_unit() {
        assert!(valid_key("battery_voltage"));
        assert!(!valid_key("battery voltage"));
        assert!(valid_unit("degC"));
        assert!(!valid_unit("V\n"));
    }
}


#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct DisplayChannel {
    key: String,
    card: bool,
    column: bool,
    decimals: Option<u8>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct DisplayConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    skin: Option<String>,
    name: String,
    logo: String,
    color: String,
    stats: bool,
    alarms: bool,
    reception: bool,
    sites: bool,
    #[serde(default)]
    map: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    order: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    widths: Option<std::collections::BTreeMap<String, u8>>,
    channels: Vec<DisplayChannel>,
    #[serde(default)]
    device_rules: std::collections::BTreeMap<Uuid, Vec<DisplayChannel>>,
}

async fn display(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
) -> Result<Json<serde_json::Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let config = sqlx::query_scalar("SELECT config FROM display_settings WHERE tenant_id=$1")
        .bind(tenant)
        .fetch_optional(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(config.unwrap_or_else(|| serde_json::json!({}))))
}

#[derive(Serialize, sqlx::FromRow)]
struct DisplaySource {
    device_id: Uuid,
    device_name: String,
    site: Option<String>,
    key: String,
    label: Option<String>,
    table_name: Option<String>,
    field_name: Option<String>,
    unit: String,
    digital: bool,
}

async fn display_channels(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
) -> Result<Json<Vec<DisplaySource>>, ApiError> {
    if auth::access(&db, &headers, tenant).await?.role != "tenant_admin" {
        return Err(ApiError(StatusCode::FORBIDDEN, "admin_required"));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let rows = sqlx::query_as(
        "SELECT s.device_id,d.name AS device_name,l.name AS site,
                s.key,s.label,m.table_name,m.field_name,s.unit,s.digital
         FROM sensors s
         JOIN devices d ON (d.tenant_id,d.id)=(s.tenant_id,s.device_id)
         LEFT JOIN sites l ON (l.tenant_id,l.id)=(d.tenant_id,d.site_id)
         LEFT JOIN campbell_mappings m
           ON (m.tenant_id,m.device_id,m.sensor_id)=(s.tenant_id,s.device_id,s.id)
         WHERE s.tenant_id=$1 ORDER BY d.name,s.device_id,s.key",
    )
    .bind(tenant)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

async fn display_keys(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
) -> Result<Json<Vec<String>>, ApiError> {
    if auth::access(&db, &headers, tenant).await?.role != "tenant_admin" {
        return Err(ApiError(StatusCode::FORBIDDEN, "admin_required"));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let keys = sqlx::query_scalar("SELECT DISTINCT key FROM sensors WHERE tenant_id=$1 ORDER BY key")
        .bind(tenant)
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(keys))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ColorChange {
    color: String,
}

fn valid_color(color: &str) -> bool {
    color.len() == 7 && color.starts_with('#') && color[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

async fn save_color(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
    Json(input): Json<ColorChange>,
) -> Result<Json<serde_json::Value>, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    if !valid_color(&input.color) {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_color"));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let config: serde_json::Value = sqlx::query_scalar(
        "INSERT INTO display_settings(tenant_id,config) VALUES ($1,jsonb_build_object('color',$2::text))
         ON CONFLICT (tenant_id) DO UPDATE SET config=display_settings.config || EXCLUDED.config
         RETURNING config",
    )
    .bind(tenant)
    .bind(input.color)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(config))
}

async fn save_display(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
    Json(input): Json<DisplayConfig>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    let mut keys = std::collections::HashSet::new();
    let widgets = ["stats", "alarms", "reception", "sites", "map"];
    let bad_order = input.order.as_ref().is_some_and(|order| {
        order.len() != widgets.len() || widgets.iter().any(|&id| !order.iter().any(|s| s.as_str() == id))
    });
    let bad_widths = input.widths.as_ref().is_some_and(|widths| {
        widths.len() != widgets.len() || widgets.iter().any(|&id| {
            let min = if matches!(id, "stats" | "alarms") { 2 } else { 1 };
            !widths.get(id).is_some_and(|n| (min..=3).contains(n))
        })
    });
    if input.skin.as_deref().is_some_and(|s| !matches!(s, "classic" | "lagoon" | "terminal" | "terra"))
        || bad_order || bad_widths || input.name.chars().count() > 40 || input.name.chars().any(char::is_control)
        || !valid_color(&input.color)
        || !(input.stats || input.alarms || input.reception || input.sites || input.map)
        || input.logo.len() > 65536
        || (!input.logo.is_empty() && !input.logo.starts_with("data:image/png;base64,iVBORw0KGgo"))
        || input.device_rules.values().any(|rules| {
            let mut seen = std::collections::HashSet::new();
            rules.len() > 128 || rules.iter().any(|c| {
                !valid_key(&c.key) || !seen.insert(c.key.as_str()) || c.decimals.is_some_and(|n| n > 6)
            })
        })
        || input.channels.len() > 4096
        || input.channels.iter().any(|c| !valid_key(&c.key)
            || !keys.insert(c.key.as_str()) || c.decimals.is_some_and(|n| n > 6))
    {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_display"));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    if !input.device_rules.is_empty() {
        let ids: Vec<Uuid> = input.device_rules.keys().copied().collect();
        let count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM devices WHERE tenant_id=$1 AND id=ANY($2::uuid[])",
        )
        .bind(tenant)
        .bind(&ids)
        .fetch_one(&mut *tx)
        .await?;
        if count != ids.len() as i64 {
            return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_display"));
        }
    }
    sqlx::query("INSERT INTO display_settings(tenant_id,config) VALUES ($1,$2)
        ON CONFLICT (tenant_id) DO UPDATE SET config=EXCLUDED.config")
        .bind(tenant)
        .bind(sqlx::types::Json(&input))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_sensor(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, device, sensor)): Path<(Uuid, Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    registry::admin(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    // Serialize with formula creation, which references inputs by key.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text || ':' || $2::uuid::text, 0))")
        .bind(tenant).bind(device).execute(&mut *tx).await?;
    let key: String = sqlx::query_scalar(
        "SELECT key FROM sensors WHERE tenant_id=$1 AND device_id=$2 AND id=$3 FOR UPDATE",
    ).bind(tenant).bind(device).bind(sensor).fetch_optional(&mut *tx).await?
        .ok_or(ApiError(StatusCode::NOT_FOUND, "sensor_not_found"))?;
    let used: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sensors WHERE tenant_id=$1 AND device_id=$2
         AND (formula->>'left'=$3 OR formula->>'right'=$3))",
    ).bind(tenant).bind(device).bind(key).fetch_one(&mut *tx).await?;
    if used {
        return Err(ApiError(StatusCode::CONFLICT, "sensor_formula_dependency"));
    }
    sqlx::query("DELETE FROM sensors WHERE tenant_id=$1 AND device_id=$2 AND id=$3")
        .bind(tenant).bind(device).bind(sensor).execute(&mut *tx).await
        .map_err(|e| {
            if let Some(db) = e.as_database_error() {
                if db.is_foreign_key_violation() {
                    let code = match db.table() {
                        Some("measurements" | "device_latest_values" | "alarm_events") => "sensor_history",
                        Some("analog_rules") => "sensor_rules",
                        _ => "sensor_connected",
                    };
                    return ApiError(StatusCode::CONFLICT, code);
                }
            }
            ApiError::from(e)
        })?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
