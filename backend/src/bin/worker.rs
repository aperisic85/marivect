//! Durable scheduler simulator; no physical polling or fabricated measurements.
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    marivect::logging();
    let db = marivect::pool().await?;
    let mut tick = tokio::time::interval(std::time::Duration::from_secs(5));
    #[cfg(unix)]
    let mut terminate = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    loop {
        tokio::select! {
            _ = tick.tick() => { match marivect::scheduler::tick(&db).await { Ok(n) if n > 0 => tracing::info!(n, "scheduler simulator cycles completed"), Ok(_) => {}, Err(error) => tracing::error!(%error, "scheduler cycle failed") } }
            _ = tokio::signal::ctrl_c() => break,
            _ = async { #[cfg(unix)] { terminate.recv().await; } #[cfg(not(unix))] { std::future::pending::<()>().await; } } => break,
        }
    }
    db.close().await;
    Ok(())
}
