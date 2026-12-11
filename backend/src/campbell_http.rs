//! Bounded, read-only DataQuery transport for explicitly approved IPv4 endpoints.
use crate::campbell::{self, DataQuery};
use std::net::{Ipv4Addr, SocketAddrV4};
use std::process::Stdio;
use tokio::io::AsyncReadExt;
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

pub async fn fetch(
    endpoint: SocketAddrV4,
    table: &str,
    next: Option<u32>,
    allowlist: &str,
) -> anyhow::Result<DataQuery> {
    anyhow::ensure!(approved(endpoint, allowlist), "endpoint not approved");
    let path = campbell::query(table, next)?;
    let url = format!("http://{endpoint}{path}");
    // Runtime image already includes curl. No shell, no config file, no redirects.
    let mut child = Command::new("curl")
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
        .kill_on_drop(true)
        .spawn()?;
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
    DataQuery::parse(&body)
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
