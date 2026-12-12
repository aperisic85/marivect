//! Bounded, read-only DataQuery transport for explicitly approved IPv4 endpoints.
use crate::campbell::{self, DataQuery};
use std::net::{Ipv4Addr, SocketAddrV4};
use std::process::Stdio;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

const MAX_BODY: usize = 2 * 1024 * 1024;

/// Exact IP:port allowlist controlled by the deployment administrator.
/// Tenant-supplied URLs, DNS, redirects and proxy environment are not accepted.
pub fn approved(endpoint: SocketAddrV4, allowlist: &str) -> bool {
    let ip = endpoint.ip();
    ip.is_private()
        && !ip.is_loopback()
        && !ip.is_unspecified()
        && endpoint.port() != 0
        && allowlist
            .split(',')
            .filter_map(|s| s.trim().parse::<SocketAddrV4>().ok())
            .any(|candidate| candidate == endpoint)
}

async fn request(
    endpoint: SocketAddrV4,
    path: &str,
    credentials: Option<(&str, &str)>,
    allowlist: &str,
) -> anyhow::Result<Vec<u8>> {
    anyhow::ensure!(approved(endpoint, allowlist), "endpoint not approved");
    anyhow::ensure!(
        path.starts_with("/?command=DataQuery&")
            || path == "/?command=BrowseSymbols&uri=dl:&format=json",
        "unsupported command"
    );
    anyhow::ensure!(!path.chars().any(char::is_control), "invalid request path");
    let url = format!("http://{endpoint}{path}");
    // Runtime image already includes curl. No shell, no config file, no redirects.
    let mut command = Command::new("curl");
    command
        .args([
            "-q",
            "--noproxy",
            "*",
            "--proto",
            "=http",
            "--connect-timeout",
            "4",
            "--max-time",
            "12",
            "--max-filesize",
            "2097152",
            "--fail",
            "--silent",
            "--header",
            "Accept: application/json",
            "--url",
            &url,
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let config = credentials
        .map(|(user, password)| credential_config(user, password))
        .transpose()?;
    if config.is_some() {
        command.args(["--config", "-"]).stdin(Stdio::piped());
    }
    let mut child = command.spawn()?;
    if let Some(config) = config {
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| anyhow::anyhow!("missing credential stream"))?;
        stdin.write_all(config.as_bytes()).await?;
        stdin.shutdown().await?;
    }
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| anyhow::anyhow!("missing response stream"))?;
    let mut body = Vec::new();
    stdout
        .take((MAX_BODY + 1) as u64)
        .read_to_end(&mut body)
        .await?;
    anyhow::ensure!(body.len() <= MAX_BODY, "response too large");
    anyhow::ensure!(child.wait().await?.success(), "HTTP request failed");
    Ok(body)
}

// Credentials go through stdin, not command-line arguments or logs.
fn credential_config(user: &str, password: &str) -> anyhow::Result<String> {
    anyhow::ensure!(
        !user.is_empty()
            && !user.contains(':')
            && user.len() <= 256
            && password.len() <= 1024
            && !user.chars().any(char::is_control)
            && !password.chars().any(char::is_control),
        "invalid credentials"
    );
    let value = format!("{user}:{password}")
        .replace('\\', "\\\\")
        .replace('"', "\\\"");
    Ok(format!("basic\nuser = \"{value}\"\n"))
}

pub async fn fetch(
    endpoint: SocketAddrV4,
    table: &str,
    next: Option<u64>,
    allowlist: &str,
    credentials: Option<(&str, &str)>,
) -> anyhow::Result<DataQuery> {
    let path = campbell::query(table, next)?;
    DataQuery::parse(&request(endpoint, &path, credentials, allowlist).await?)
}

#[derive(serde::Deserialize)]
struct Symbols {
    symbols: Vec<Symbol>,
}

#[derive(serde::Deserialize)]
struct Symbol {
    name: String,
    #[serde(rename = "type")]
    kind: Option<u32>,
}

pub async fn browse(
    endpoint: SocketAddrV4,
    allowlist: &str,
    credentials: Option<(&str, &str)>,
) -> anyhow::Result<Vec<String>> {
    let body = request(
        endpoint,
        "/?command=BrowseSymbols&uri=dl:&format=json",
        credentials,
        allowlist,
    )
    .await?;
    let symbols: Symbols = serde_json::from_slice(&body)?;
    let mut tables: Vec<String> = symbols
        .symbols
        .into_iter()
        .filter(|s| s.kind == Some(6) && campbell::query(&s.name, None).is_ok())
        .map(|s| s.name)
        .collect();
    tables.sort();
    tables.dedup();
    Ok(tables)
}

pub fn endpoint(ip: Ipv4Addr, port: u16) -> SocketAddrV4 {
    SocketAddrV4::new(ip, port)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_private_allowlist() {
        let list = "192.168.10.20:80, 10.1.2.3:8080,127.0.0.1:80";
        assert!(approved("192.168.10.20:80".parse().unwrap(), list));
        assert!(!approved("192.168.10.20:81".parse().unwrap(), list));
        assert!(!approved("127.0.0.1:80".parse().unwrap(), list));
        assert!(!approved("169.254.169.254:80".parse().unwrap(), list));
        assert!(!approved("10.1.2.4:8080".parse().unwrap(), list));
    }
}
