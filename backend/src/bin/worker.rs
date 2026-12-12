//! Worker service. Legacy scheduler simulator is deliberately not executed.
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    marivect::logging();
    let db = marivect::pool().await?;
    let mut tick = tokio::time::interval(std::time::Duration::from_secs(30));
    #[cfg(unix)]
    let mut terminate = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    loop {
        tokio::select! {
            _ = tick.tick() => {
                if let Err(error) = sqlx::query("SELECT 1").execute(&db).await {
                    tracing::error!(%error, "worker database check failed");
                }
            }
            _ = tokio::signal::ctrl_c() => break,
            _ = async { #[cfg(unix)] { terminate.recv().await; } #[cfg(not(unix))] { std::future::pending::<()>().await; } } => break,
        }
    }
    db.close().await;
    Ok(())
}
