#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let db = marivect::pool().await?;
    sqlx::migrate!("./migrations").run(&db).await?;
    let email = std::env::var("SUPERADMIN_EMAIL").unwrap_or_default();
    if email.trim().is_empty() {
        return Ok(());
    }
    let email = marivect::auth::email(&email).ok_or_else(|| anyhow::anyhow!("Invalid SUPERADMIN_EMAIL"))?;
    let mut tx = db.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(82405719)").execute(&mut *tx).await?;
    let configured: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM platform_admins)")
        .fetch_one(&mut *tx).await?;
    if configured {
        return Ok(());
    }
    let empty: bool = sqlx::query_scalar("SELECT NOT EXISTS(SELECT 1 FROM users)")
        .fetch_one(&mut *tx).await?;
    let id = if empty {
        let password = std::env::var("SUPERADMIN_PASSWORD").unwrap_or_default();
        anyhow::ensure!((12..=1024).contains(&password.len()), "Set SUPERADMIN_PASSWORD for first installation (12-1024 bytes)");
        let id = uuid::Uuid::new_v4();
        sqlx::query("INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)")
            .bind(id).bind(email).bind(marivect::auth::password_hash(&password)?)
            .execute(&mut *tx).await?;
        id
    } else {
        let id: Option<uuid::Uuid> = sqlx::query_scalar(
            "SELECT u.id FROM users u WHERE u.active AND u.email=$1 AND EXISTS
             (SELECT 1 FROM memberships m WHERE m.user_id=u.id AND m.role='tenant_admin')")
            .bind(email).fetch_optional(&mut *tx).await?;
        id.ok_or_else(|| anyhow::anyhow!("SUPERADMIN_EMAIL must match an active tenant administrator"))?
    };
    sqlx::query("INSERT INTO platform_admins(user_id) VALUES($1)").bind(id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM sessions WHERE user_id=$1").bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    println!("Platform administrator configured. Sign in again.");
    Ok(())
}
