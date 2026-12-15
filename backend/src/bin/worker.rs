//! Worker service. Legacy scheduler simulator is deliberately not executed.
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    marivect::logging();
    let db = marivect::pool().await?;
    let mut links = tokio::time::interval(std::time::Duration::from_secs(10));
    let mut tick = tokio::time::interval(std::time::Duration::from_secs(2));
    #[cfg(unix)]
    let mut terminate = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    loop {
        tokio::select! {
            _ = links.tick() => {
                if let Err(error) = marivect::alarms::check_links(&db).await {
                    tracing::error!(%error, "communication alarm check failed");
                }
            }
            _ = tick.tick() => {
                if let Err(error) = marivect::pull::tick(&db).await {
                    tracing::error!(%error, "worker poll failed");
                }
            }
            _ = tokio::signal::ctrl_c() => break,
            _ = async { #[cfg(unix)] { terminate.recv().await; } #[cfg(not(unix))] { std::future::pending::<()>().await; } } => break,
        }
    }
    db.close().await;
    Ok(())
}
