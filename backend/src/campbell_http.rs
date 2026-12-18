//! Bounded, read-only DataQuery transport for operator diagnostics.
use crate::campbell::{self, DataQuery};
use std::net::Ipv4Addr;
use std::process::Stdio;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

const MAX_BODY: usize = 2 * 1024 * 1024;

/// Validate host:port only; no URL paths, userinfo, or arbitrary schemes.
pub fn parse_endpoint(value: &str) -> Option<(&str, u16)> {
    if value.len() > 259 {
        return None;
    }
    let (host, port) = value.rsplit_once(':')?;
    if port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let port = port.parse::<u16>().ok().filter(|p| *p != 0)?;
    if let Ok(ip) = host.parse::<Ipv4Addr>() {
        return permitted_ip(ip).then_some((host, port));
    }
    if host.len() > 253
        || !host.contains('.')
        || !host
            .rsplit('.')
            .next()
            .is_some_and(|label| label.bytes().all(|b| b.is_ascii_alphabetic()))
        || !host.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
    {
        return None;
    }
    Some((host, port))
}

fn permitted_ip(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    a != 0 && a != 127 && a < 224 && !(a == 169 && b == 254)
}

/// Browser-triggered diagnostics must not access private or special-purpose networks.
fn public_ip(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    permitted_ip(ip)
        && !ip.is_private()
        && !(a == 100 && (64..=127).contains(&b))
        && !(a == 192 && b == 0 && (c == 0 || c == 2))
        && !(a == 198 && (b == 18 || b == 19 || (b == 51 && c == 100)))
        && !(a == 203 && b == 0 && c == 113)
        && !(a == 192 && b == 88 && c == 99)
}

/// Resolve once, reject disallowed answers and pin the selected IPv4 address.
/// Resolve once and pin curl to the checked IPv4 address. API has no egress.
async fn resolve(host: &str, port: u16, public_only: bool) -> anyhow::Result<Ipv4Addr> {
    let addresses = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        tokio::net::lookup_host((host, port)),
    )
    .await??;
    let mut chosen = None;
    for address in addresses {
        if let std::net::IpAddr::V4(ip) = address.ip() {
            anyhow::ensure!(
                permitted_ip(ip) && (!public_only || public_ip(ip)),
                "blocked destination address"
            );
            chosen.get_or_insert(ip);
        }
    }
    chosen.ok_or_else(|| anyhow::anyhow!("no usable IPv4 address"))
}

async fn request(
    endpoint: &str,
    path: &str,
    credentials: Option<(&str, &str)>,
    public_only: bool,
) -> anyhow::Result<Vec<u8>> {
    let (host, port) =
        parse_endpoint(endpoint).ok_or_else(|| anyhow::anyhow!("invalid endpoint"))?;
    let ip = resolve(host, port, public_only).await.map_err(|e| {
        if e.to_string()=="blocked destination address" { e } else { anyhow::anyhow!("dns") }
    })?;
    let pinned = format!("{host}:{port}:{ip}");
    anyhow::ensure!(
        path.starts_with("/?command=DataQuery&")
            || path == "/?command=BrowseSymbols&uri=dl:&format=json",
        "unsupported command"
    );
    anyhow::ensure!(!path.chars().any(char::is_control), "invalid request path");
    let url = format!("http://{host}:{port}{path}");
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
            "30",
            "--max-filesize",
            "2097152",
            "--fail",
            "--silent",
            "--header",
            "Accept: application/json",
            "--resolve",
            &pinned,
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
    let status = child.wait().await?;
    if !status.success() {
        anyhow::bail!(match status.code() {
            Some(7) => "connect",
            Some(22) => "http_status",
            Some(28) => "timeout",
            Some(63) => "response too large",
            _ => "HTTP request failed",
        });
    }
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
    endpoint: &str,
    table: &str,
    next: Option<u64>,
    credentials: Option<(&str, &str)>,
) -> anyhow::Result<DataQuery> {
    let path = campbell::query(table, next)?;
    DataQuery::parse(&request(endpoint, &path, credentials, false).await?)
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
    endpoint: &str,
    credentials: Option<(&str, &str)>,
) -> anyhow::Result<Vec<String>> {
    let body = request(
        endpoint,
        "/?command=BrowseSymbols&uri=dl:&format=json",
        credentials,
        false,
    )
    .await?;
    parse_symbols(&body)
}

fn parse_symbols(body: &[u8]) -> anyhow::Result<Vec<String>> {
    let symbols: Symbols = serde_json::from_slice(body)?;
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

/// Public-only discovery used by the isolated HTTP service. Never returns raw records.
pub async fn discover(
    pull: Option<(Option<u64>, i32)>,
    endpoint: &str,
    table: Option<&str>,
    credentials: Option<(&str, &str)>,
) -> anyhow::Result<serde_json::Value> {
    if let Some(table) = table {
        let path = if let Some((next, n)) = pull {
            let path = campbell::query(table, next)?;
            if next.is_none() {
                path.replace("&p1=1&", &format!("&p1={n}&"))
            } else {
                path
            }
        } else {
            campbell::query(table, None)?
        };
        let body = request(endpoint, &path, credentials, true).await?;
        let data = DataQuery::parse(&body).map_err(|_| anyhow::anyhow!("invalid_data"))?;
        anyhow::ensure!(data.head.fields.len() <= 512, "too many fields");
        if pull.is_some() {
            return Ok(serde_json::from_slice(&body)?);
        }
        let fields: Vec<_> = data
            .head
            .fields
            .iter()
            .enumerate()
            .map(|(i,f)| {
                let numeric = data.data.last().and_then(|row| row.vals.get(i)).filter(|v| !v.is_null())
                    .map(|v| v.as_f64().or_else(|| v.as_str()?.parse::<f64>().ok()).is_some_and(f64::is_finite));
                serde_json::json!({"name":f.name,"units":f.units,"numeric":numeric})
            })
            .collect();
        Ok(serde_json::json!({"table":table,"fields":fields,"records":data.data.len()}))
    } else {
        let body = request(
            endpoint,
            "/?command=BrowseSymbols&uri=dl:&format=json",
            credentials,
            true,
        )
        .await?;
        let tables = parse_symbols(&body)?;
        anyhow::ensure!(tables.len() <= 512, "too many tables");
        Ok(serde_json::json!({"tables":tables}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_discovery_blocks_internal_addresses() {
        for ip in [
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "100.100.100.200",
            "169.254.169.254",
            "127.0.0.1",
        ] {
            assert!(!public_ip(ip.parse().unwrap()));
        }
        assert!(public_ip("8.8.8.8".parse().unwrap()));
    }

    #[test]
    fn validates_host_and_port() {
        assert_eq!(
            parse_endpoint("sample.ddns.net:8010"),
            Some(("sample.ddns.net", 8010))
        );
        assert!(parse_endpoint("192.168.10.20:80").is_some());
        for value in [
            "127.0.0.1:80",
            "169.254.169.254:80",
            "http://sample.ddns.net:8010",
            "sample.ddns.net:0",
            "sample.ddns.net:65536",
            "user@sample.ddns.net:80",
            "sample.ddns.net:80/path",
            "db:5432",
            "0x7f.0.0.1:80",
        ] {
            assert!(parse_endpoint(value).is_none());
        }
    }
}
