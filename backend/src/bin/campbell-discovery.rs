//! Isolated read-only discovery service. No database configuration or credentials.
use axum::{extract::DefaultBodyLimit, http::StatusCode, routing::post, Json, Router};
use marivect::{campbell_discovery::DiscoveryRequest, campbell_http, ApiError};

static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);

async fn discover(
    Json(input): Json<DiscoveryRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if !input.valid() {
        return Err(ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_discovery",
        ));
    }
    let _permit = SLOTS
        .try_acquire()
        .map_err(|_| ApiError(StatusCode::TOO_MANY_REQUESTS, "discovery_busy"))?;
    let credentials =
        (!input.username.is_empty()).then_some((input.username.as_str(), input.password.as_str()));
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(input.timeout_seconds as u64),
        campbell_http::discover(
            input.pull,
            &input.endpoint,
            input.table.as_deref(),
            credentials,
        ),
    )
    .await
    .map_err(|_| ApiError(StatusCode::GATEWAY_TIMEOUT, "timeout"))?
    .map_err(|e| ApiError(StatusCode::BAD_GATEWAY, match e.to_string().as_str() {
        "dns" => "dns",
        "blocked destination address" => "blocked_ip",
        "connect" => "connect",
        "http_status" => "http_status",
        "timeout" => "timeout",
        "response too large" => "oversize",
        "invalid_data" => "invalid_data",
        _ => "campbell_unreachable",
    }))?;
    Ok(Json(result))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let app = Router::new()
        .route("/discover", post(discover))
        .layer(DefaultBodyLimit::max(8192));
    let listener = tokio::net::TcpListener::bind("0.0.0.0:8081").await?;
    axum::serve(listener, app).await?;
    Ok(())
}
