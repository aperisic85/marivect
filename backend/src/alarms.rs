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
        .route("/api/v1/tenants/{tenant}/devices/{device}/alarm-rules", get(rules).put(configure))
        .route("/api/v1/tenants/{tenant}/alarms", get(list).put(save_escalation))
        .route("/api/v1/tenants/{tenant}/alarms/{id}/ack", post(ack))
}

async fn save_escalation(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
    Json(minutes): Json<Vec<i32>>,
) -> Result<StatusCode, ApiError> {
    crate::registry::admin(&db, &headers, tenant).await?;
    if minutes.len()!=3 || minutes.iter().any(|m| !(0..=1440).contains(m)) {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_escalation"));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    sqlx::query("INSERT INTO alarm_escalation(tenant_id,minutes) VALUES($1,$2)
                 ON CONFLICT(tenant_id) DO UPDATE SET minutes=excluded.minutes")
        .bind(tenant).bind(minutes).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn list(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path(tenant): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let minutes: Vec<i32> = sqlx::query_scalar(
        "SELECT minutes FROM alarm_escalation WHERE tenant_id=$1",
    ).bind(tenant).fetch_optional(&mut *tx).await?.unwrap_or_else(|| vec![30,10,5]);
    let rows: Vec<Value> = sqlx::query_scalar(
        "WITH events AS (
           SELECT * FROM alarm_events WHERE tenant_id=$1 AND (cleared_at IS NULL OR acknowledged_at IS NULL)
           UNION ALL
           (SELECT * FROM alarm_events WHERE tenant_id=$1 AND cleared_at IS NOT NULL AND acknowledged_at IS NOT NULL
            ORDER BY started_at DESC LIMIT 200)
         )
         SELECT jsonb_build_object('id',a.id,'device',a.device_id,'name',d.name,'site',l.name,
           'label',CASE WHEN a.condition='offline' THEN 'Prekid komunikacije' WHEN a.condition='geofence' THEN 'Izlazak iz zone sidrišta' ELSE coalesce(s.label,s.key) END,
           'escalated',a.cleared_at IS NULL AND a.acknowledged_at IS NULL
              AND ($2::integer[])[a.priority]>0
              AND now()>=a.detected_at+make_interval(mins=>($2::integer[])[a.priority]),
           'kind',a.condition,'trip',a.trip_value,'unit',CASE WHEN a.condition='geofence' THEN 'm' ELSE s.unit END,'note',a.ack_note,'muted',o.muted_until,'priority',a.priority,'start',a.started_at,
           'end',a.cleared_at,'reason',a.end_reason,'ack',a.acknowledged_at,'by',a.acknowledged_by,
           'last',CASE WHEN a.condition='offline' THEN o.last_seen WHEN a.condition='geofence' THEN g.stamp ELSE v.observed_at END,'stale',d.expected_interval_seconds IS NOT NULL AND
                v.received_at < now()-make_interval(secs=>3*d.expected_interval_seconds))
         FROM events a JOIN devices d ON (d.tenant_id,d.id)=(a.tenant_id,a.device_id)
         LEFT JOIN sensors s ON (s.tenant_id,s.id)=(a.tenant_id,coalesce(a.sensor_id,a.analog_id))
         LEFT JOIN gps_fences g ON (g.tenant_id,g.device_id)=(a.tenant_id,a.device_id)
         LEFT JOIN alarm_options o ON (o.tenant_id,o.device_id)=(a.tenant_id,a.device_id)
         LEFT JOIN sites l ON (l.tenant_id,l.id)=(d.tenant_id,d.site_id)
         LEFT JOIN device_latest_values v ON (v.tenant_id,v.sensor_id)=(a.tenant_id,s.id)
         ORDER BY (a.cleared_at IS NULL) DESC,(a.acknowledged_at IS NULL) DESC,a.priority DESC,a.started_at DESC",
    )
    .bind(tenant)
    .bind(&minutes)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(json!({"events":rows,"minutes":minutes})))
}

#[derive(serde::Deserialize)]
struct Confirmation {
    note: String,
}

async fn ack(
    State(db): State<PgPool>,
    headers: HeaderMap,
    Path((tenant, id)): Path<(Uuid, Uuid)>,
    body: Option<Json<Confirmation>>,
) -> Result<StatusCode, ApiError> {
    let user = auth::session(&db, &headers).await?;
    auth::csrf(&headers, &user)?;
    let member = auth::access(&db, &headers, tenant).await?;
    if !matches!(member.role.as_str(), "operator" | "tenant_admin") {
        return Err(ApiError(StatusCode::FORBIDDEN, "admin_required"));
    }
    let mut tx = tenant_tx(&db, tenant).await?;
    let note = body.map(|Json(v)| v.note.trim().to_owned()).filter(|v| !v.is_empty());
    if note.as_ref().is_some_and(|s| s.chars().count()>500) {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_note"));
    }
    let result = sqlx::query("UPDATE alarm_events SET acknowledged_at=now(),acknowledged_by=$3,ack_note=$4
        WHERE tenant_id=$1 AND id=$2 AND acknowledged_at IS NULL")
        .bind(tenant).bind(id).bind(user.email).bind(note).execute(&mut *tx).await?;
    tx.commit().await?;
    if result.rows_affected() == 0 {
        return Err(ApiError(StatusCode::CONFLICT, "alarm_changed"));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn check_links(db: &PgPool) -> Result<(), sqlx::Error> {
    let tenants: Vec<Uuid> = sqlx::query_scalar("SELECT * FROM link_tenants()").fetch_all(db).await?;
    for tenant in tenants {
        let mut tx = tenant_tx(db, tenant).await?;
        sqlx::query("WITH due AS (
             SELECT device_id,coalesce(last_seen,enabled_at)+make_interval(secs=>timeout_s) AS due_at
             FROM alarm_options WHERE tenant_id=$1 AND timeout_s>0
             AND coalesce(last_seen,enabled_at)+make_interval(secs=>timeout_s)<=now()
             FOR UPDATE SKIP LOCKED)
             INSERT INTO alarm_events(tenant_id,device_id,condition,priority,started_at)
             SELECT $1,device_id,'offline',2,due_at FROM due ON CONFLICT DO NOTHING")
            .bind(tenant).execute(&mut *tx).await?;
        tx.commit().await?;
    }
    Ok(())
}

async fn rules(
    State(db): State<PgPool>, headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>, ApiError> {
    auth::access(&db, &headers, tenant).await?;
    let mut tx = tenant_tx(&db, tenant).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',s.id,'name',coalesce(s.label,s.key),'unit',s.unit,
         'table',m.table_name,'limits',r.limits,'value',v.value_number)
         FROM sensors s LEFT JOIN analog_rules r ON (r.tenant_id,r.sensor_id)=(s.tenant_id,s.id)
         LEFT JOIN campbell_mappings m ON (m.tenant_id,m.sensor_id)=(s.tenant_id,s.id)
         LEFT JOIN device_latest_values v ON (v.tenant_id,v.sensor_id)=(s.tenant_id,s.id)
         WHERE s.tenant_id=$1 AND s.device_id=$2 AND NOT s.digital ORDER BY coalesce(s.label,s.key),s.id",
    ).bind(tenant).bind(device).fetch_all(&mut *tx).await?;
    let options: Option<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('timeout',timeout_s,'muted',muted_until)
         FROM alarm_options WHERE tenant_id=$1 AND device_id=$2",
    ).bind(tenant).bind(device).fetch_optional(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(json!({"channels": rows,"options":options})))
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct Limits {
    ll: Option<f64>, lo: Option<f64>, hi: Option<f64>, hh: Option<f64>,
    hysteresis: f64, delay: i32,
}
#[derive(serde::Deserialize)]
#[serde(tag="action",rename_all="snake_case",deny_unknown_fields)]
enum Change {
    Set { sensor: Uuid, limits: Limits },
    Disable { sensor: Uuid },
    Link { seconds: i32 },
    Mute { minutes: i32 },
}

fn invalid() -> ApiError {
    ApiError(StatusCode::UNPROCESSABLE_ENTITY, "invalid_alarm_rule")
}

async fn configure(
    State(db): State<PgPool>, headers: HeaderMap,
    Path((tenant, device)): Path<(Uuid, Uuid)>, Json(change): Json<Change>,
) -> Result<StatusCode, ApiError> {
    crate::registry::admin(&db,&headers,tenant).await?;
    let mut tx=tenant_tx(&db,tenant).await?;
    crate::communication::lock_device(&mut tx,tenant,device).await?;
    let exists: bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM devices WHERE tenant_id=$1 AND id=$2)")
        .bind(tenant).bind(device).fetch_one(&mut *tx).await?;
    if !exists {return Err(ApiError(StatusCode::NOT_FOUND,"device_not_found"));}
    match &change {
        Change::Link{seconds} => {
            if *seconds!=0 && !(10..=604800).contains(seconds) {return Err(invalid());}
            sqlx::query("INSERT INTO alarm_options(tenant_id,device_id,timeout_s,last_seen)
                SELECT $1,$2,$3,max(received_at) FROM ingestion_events WHERE tenant_id=$1 AND device_id=$2 AND status='processed'
                ON CONFLICT(tenant_id,device_id) DO UPDATE SET timeout_s=$3,last_seen=excluded.last_seen,enabled_at=now()")
                .bind(tenant).bind(device).bind(*seconds).execute(&mut *tx).await?;
            sqlx::query("UPDATE alarm_events SET cleared_at=now(),end_reason='disabled'
                WHERE tenant_id=$1 AND device_id=$2 AND condition='offline' AND cleared_at IS NULL")
                .bind(tenant).bind(device).execute(&mut *tx).await?;
        }
        Change::Mute{minutes} => {
            if !(0..=1440).contains(minutes) {return Err(invalid());}
            sqlx::query("INSERT INTO alarm_options(tenant_id,device_id,muted_until)
                 VALUES($1,$2,CASE WHEN $3::integer>0 THEN now()+make_interval(mins=>$3) END)
                 ON CONFLICT(tenant_id,device_id) DO UPDATE SET muted_until=excluded.muted_until")
                .bind(tenant).bind(device).bind(*minutes).execute(&mut *tx).await?;
        }
        Change::Set{sensor,..} | Change::Disable{sensor} => {
            let valid: Option<bool> = sqlx::query_scalar(
                "SELECT NOT digital FROM sensors WHERE tenant_id=$1 AND device_id=$2 AND id=$3 FOR UPDATE")
                .bind(tenant).bind(device).bind(*sensor).fetch_optional(&mut *tx).await?;
            if valid!=Some(true) {return Err(invalid());}
            if let Change::Set{limits:l,..}=&change {
                let thresholds: Vec<f64>=[l.ll,l.lo,l.hi,l.hh].into_iter().flatten().collect();
                if thresholds.is_empty() || !(0..=604800).contains(&l.delay)
                    || !(0.0..=1e15).contains(&l.hysteresis)
                    || thresholds.iter().any(|v| v.abs()>1e15)
                    || thresholds.windows(2).any(|p| p[1]-p[0]<=l.hysteresis) {
                    return Err(invalid());
                }
                sqlx::query("INSERT INTO analog_rules(tenant_id,device_id,sensor_id,limits) VALUES($1,$2,$3,$4)
                   ON CONFLICT(tenant_id,sensor_id) DO UPDATE SET limits=excluded.limits,candidate=NULL,since=NULL")
                    .bind(tenant).bind(device).bind(*sensor).bind(sqlx::types::Json(l)).execute(&mut *tx).await?;
            } else {
                sqlx::query("DELETE FROM analog_rules WHERE tenant_id=$1 AND sensor_id=$2")
                    .bind(tenant).bind(*sensor).execute(&mut *tx).await?;
            }
            sqlx::query("UPDATE alarm_events SET cleared_at=now(),end_reason='disabled'
                WHERE tenant_id=$1 AND analog_id=$2 AND cleared_at IS NULL")
                .bind(tenant).bind(*sensor).execute(&mut *tx).await?;
        }
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
