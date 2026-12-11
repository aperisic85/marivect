//! Read-only diagnostic. Does not ingest or advance a cursor.
use std::net::SocketAddrV4;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    anyhow::ensure!(
        args.len() == 2 || args.len() == 3,
        "usage: campbell-probe IP:PORT TABLE [NEXT_RECORD]"
    );
    let endpoint: SocketAddrV4 = args[0].parse()?;
    let next = args.get(2).map(|s| s.parse::<u32>()).transpose()?;
    let allowlist = std::env::var("CAMPBELL_ALLOWED_ENDPOINTS").unwrap_or_default();
    let data = marivect::campbell_http::fetch(endpoint, &args[1], next, &allowlist).await?;
    println!("Records: {}; more: {}", data.data.len(), data.more);
    for field in &data.head.fields {
        println!("Field: {:?}; unit: {:?}", field.name, field.units);
    }
    for record in data.data.iter().take(5) {
        println!("Record: {}; time: {:?}", record.no, record.time);
    }
    Ok(())
}
