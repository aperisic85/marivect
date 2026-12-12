//! Read-only diagnostic. Does not ingest or advance a cursor.
use std::net::SocketAddrV4;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    anyhow::ensure!(
        args.len() == 2 || args.len() == 3,
        "usage: campbell-probe IP:PORT --browse | TABLE [NEXT_RECORD]"
    );
    let endpoint: SocketAddrV4 = args[0].parse()?;
    let next = args.get(2).map(|s| s.parse::<u64>()).transpose()?;
    let allowlist = std::env::var("CAMPBELL_ALLOWED_ENDPOINTS").unwrap_or_default();
    let username = std::env::var("CAMPBELL_USERNAME").unwrap_or_default();
    let password = std::env::var("CAMPBELL_PASSWORD").unwrap_or_default();
    anyhow::ensure!(
        !username.is_empty() || password.is_empty(),
        "username required"
    );
    let credentials = (!username.is_empty()).then_some((username.as_str(), password.as_str()));
    if args[1] == "--browse" {
        anyhow::ensure!(next.is_none(), "browse takes no cursor");
        for table in marivect::campbell_http::browse(endpoint, &allowlist, credentials).await? {
            println!("Table: {table}");
        }
        return Ok(());
    }
    let data =
        marivect::campbell_http::fetch(endpoint, &args[1], next, &allowlist, credentials).await?;
    println!("Records: {}; more: {}", data.data.len(), data.more);
    for field in &data.head.fields {
        println!("Field: {:?}; unit: {:?}", field.name, field.units);
    }
    for record in data.data.iter().take(5) {
        println!("Record: {:?}; time: {:?}", record.no, record.time);
    }
    Ok(())
}
