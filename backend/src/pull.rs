use crate::{
    campbell::DataQuery, campbell_discovery::DiscoveryRequest, campbell_profiles::relay,
    communication, secret::Vault, tenant_tx,
};
use anyhow::{ensure, Context};
use sqlx::PgPool;
use uuid::Uuid;
type Job = (Uuid, Uuid, String, Uuid);

pub async fn tick(db: &PgPool) -> anyhow::Result<()> {
    for _ in 0..16 {
        let Some(job) = sqlx::query_as::<_, Job>("SELECT * FROM claim_campbell()")
            .fetch_optional(db)
            .await?
        else {
            break;
        };
        if let Err(error) = run(db, &job).await {
            let detail = if let Some(sqlx::Error::Database(db_error)) = error.downcast_ref::<sqlx::Error>() {
                tracing::warn!(device=%job.1,table=%job.2,sql_error=%db_error.message(),"Campbell database error");
                format!("PostgreSQL {} · {}", db_error.code().as_deref().unwrap_or("?"),
                    db_error.constraint().unwrap_or("provjeri worker log"))
            } else if error.is::<sqlx::Error>() {
                "Greška pristupa bazi.".to_owned()
            } else {
                error.to_string().chars().take(240).collect()
            };
            let (t, d, name, lease) = job;
            let mut tx = tenant_tx(db, t).await?;
            sqlx::query("UPDATE campbell_tables SET pull_status='error',pull_detail=$5,attempted_at=now(),lease=NULL,due_at=now()+make_interval(secs=>interval_seconds) WHERE tenant_id=$1 AND device_id=$2 AND table_name=$3 AND lease=$4")
 .bind(t).bind(d).bind(&name).bind(lease).bind(&detail).execute(&mut *tx).await?;
            tx.commit().await?;
            tracing::warn!(device=%d,table=%name,reason=%detail,"Campbell pull failed");
        }
    }
    Ok(())
}

#[derive(sqlx::FromRow)]
struct Config {
    endpoint: String,
    secret: Option<Vec<u8>>,
    timeout_seconds: i32,
    clock_offset_minutes: i32,
    initial_records: i32,
    pull_cursor: Option<i64>,
}
async fn run(db: &PgPool, job: &Job) -> anyhow::Result<()> {
    let (t, d, name, lease) = job;
    let mut tx = tenant_tx(db, *t).await?;
    let cfg:Config=sqlx::query_as("SELECT endpoint,secret,timeout_seconds,clock_offset_minutes,initial_records,pull_cursor FROM campbell_profiles JOIN campbell_tables USING(tenant_id,device_id) WHERE tenant_id=$1 AND device_id=$2 AND table_name=$3 AND lease=$4 AND selected AND pull_enabled")
 .bind(t).bind(d).bind(name).bind(lease).fetch_one(&mut *tx).await?;
    tx.commit().await?;
    let (username, password) = match cfg.secret {
        None => Default::default(),
        Some(blob) => Vault::new(*t, *d, &cfg.endpoint)
            .and_then(|v| v.open(blob))
            .map_err(|_| anyhow::anyhow!("Nije moguće dešifrirati prijavu. Provjeri MARIVECT_KEY."))?,
    };
    let req = DiscoveryRequest {
        endpoint: cfg.endpoint,
        username,
        password,
        table: Some(name.clone()),
        timeout_seconds: cfg.timeout_seconds,
        pull: Some((cfg.pull_cursor.map(|n| n as u64), cfg.initial_records)),
    };
    let mut data = DataQuery::parse(&serde_json::to_vec(&relay(req).await?)?)?;
    let offset = chrono::FixedOffset::east_opt(cfg.clock_offset_minutes * 60).context("offset")?;
    let mut tx = tenant_tx(db, *t).await?;
    communication::lock_device(&mut tx, *t, *d).await?;
    sqlx::query("SELECT 1 FROM campbell_tables WHERE tenant_id=$1 AND device_id=$2 AND table_name=$3 AND lease=$4 FOR UPDATE")
 .bind(t).bind(d).bind(name).bind(lease).fetch_one(&mut *tx).await?;
    let fields:Vec<(String,String,Uuid,bool)>=sqlx::query_as("SELECT field_name,unit,sensor_id,s.digital FROM campbell_mappings m JOIN sensors s ON (s.tenant_id,s.device_id,s.id)=(m.tenant_id,m.device_id,m.sensor_id) WHERE m.tenant_id=$1 AND m.device_id=$2 AND m.table_name=$3")
 .bind(t).bind(d).bind(name).fetch_all(&mut *tx).await?;
    ensure!(!fields.is_empty(), "no mapping");
    for f in &mut data.head.fields {
        f.units.get_or_insert_with(String::new);
    }
    for (field, unit, _, digital) in &fields {
        ensure!(data.head.fields.iter().any(|f| f.name == *field &&
            (*digital || f.units.as_ref()==Some(unit))),
            "Provjeri polje i jedinicu u mapiranju: {}",field);
    }
    let mut skipped = 0usize;
    let mut first_bad = None;
    data.data.sort_by_key(|r| r.no);
    let mut next = cfg.pull_cursor;
    let mut previous = None;
    let mut inserted_any = false;
    for row in &data.data {
        let no = i64::try_from(row.no.context("missing record number")?)?;
        let time = DataQuery::timestamp(row, offset)?;
        if let Some(expected) = next {
            if no < expected {
                // A repeated boundary record is common. Only ignore an exact
                // persisted identity, never an unseen sample after a counter reset.
                let id = format!("cb:{name}:{no}:{}",time.timestamp_micros());
                let known: bool = sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM ingestion_events
                     WHERE tenant_id=$1 AND device_id=$2 AND message_id=$3)",
                ).bind(t).bind(d).bind(id).fetch_one(&mut *tx).await?;
                ensure!(known,
                    "Očekivan zapis {expected}, primljen nepoznat zapis {no} ({time}). Provjeri sat i brojilo pa uskladi tablicu.");
                previous = Some(no);
                continue;
            }
        }
        next = no.checked_add(1);
        ensure!(next.is_some(), "cursor overflow");
        let event = Uuid::new_v4();
        let payload = serde_json::json!({"source":"campbell","table":name,"record":no,"time":time,"values":row.vals});
        let mut valid = Vec::new();
        for (field, unit, sensor, digital) in &fields {
            let unit = if *digital {
                data.head.fields.iter().find(|f| f.name == *field)
                    .and_then(|f| f.units.as_deref()).unwrap_or_default()
            } else { unit.as_str() };
            match data.numeric(row, field, unit) {
                Ok(value) => valid.push((*sensor,value)),
                Err(_) => {
                    skipped += 1;
                    first_bad.get_or_insert_with(|| format!("{field} · zapis {no}"));
                }
            }
        }
        let inserted=sqlx::query("INSERT INTO ingestion_events(id,tenant_id,device_id,message_id,payload,status) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id,device_id,message_id) DO NOTHING")
 .bind(event).bind(t).bind(d).bind(format!("cb:{name}:{no}:{}",time.timestamp_micros())).bind(payload).bind(if valid.is_empty() {"failed"} else {"processed"}).execute(&mut *tx).await?;
        if inserted.rows_affected() == 0 {
            continue;
        }
        inserted_any = true;
        if valid.is_empty() { continue; }
        for (sensor,value) in valid {
            sqlx::query("INSERT INTO measurements(tenant_id,device_id,sensor_id,event_id,observed_at,value_number) VALUES($1,$2,$3,$4,$5,$6)")
 .bind(t).bind(d).bind(sensor).bind(event).bind(time).bind(value).execute(&mut *tx).await?;
            sqlx::query("INSERT INTO device_latest_values(tenant_id,device_id,sensor_id,observed_at,value_number) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,sensor_id) DO UPDATE SET observed_at=excluded.observed_at,value_number=excluded.value_number,received_at=excluded.received_at WHERE excluded.observed_at>device_latest_values.observed_at")
 .bind(t).bind(d).bind(sensor).bind(time).bind(value).execute(&mut *tx).await?;
        }
        sqlx::query("SELECT calculate_channels($1,$2,$3)")
            .bind(t).bind(d).bind(event).execute(&mut *tx).await?;
    }
    let advanced = next != cfg.pull_cursor;
    if !advanced {
        if let (Some(no), Some(expected)) = (previous, next) {
            ensure!(!data.more && no.checked_add(1)==Some(expected),
                "Očekivan zapis {expected}, zadnji vraćeni zapis {no}. Provjeri sat i brojilo pa uskladi tablicu.");
        }
    }
    let warning = first_bad.map(|field| format!("Preskočeno nebrojčanih vrijednosti: {skipped}. Prva: {field}"));
    if let Some(reason) = &warning {
        tracing::warn!(device=%d,table=%name,%reason,"Campbell invalid samples");
    }
    sqlx::query("UPDATE campbell_tables SET attempted_at=now(),pull_detail=$8,pull_cursor=$5,lease=NULL,pull_status=$6,last_pull=now(),due_at=now()+make_interval(secs=>CASE WHEN $7 THEN 1 ELSE interval_seconds END) WHERE tenant_id=$1 AND device_id=$2 AND table_name=$3 AND lease=$4")
 .bind(t).bind(d).bind(name).bind(lease).bind(next).bind(if warning.is_some(){"partial"}else if !inserted_any{"empty"}else{"ok"}).bind(data.more&&advanced).bind(warning).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}
