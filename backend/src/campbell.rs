//! Campbell CSIJSON DataQuery response decoder. Transport is separate.
use chrono::{DateTime, FixedOffset, NaiveDateTime, Utc};
use serde::Deserialize;

#[derive(Debug, Deserialize)]
pub struct Field {
    pub name: String,
    #[serde(default)]
    pub units: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct Header {
    pub fields: Vec<Field>,
}

#[derive(Debug, Deserialize)]
pub struct Record {
    pub time: String,
    pub no: Option<u64>,
    pub vals: Vec<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
pub struct DataQuery {
    pub head: Header,
    #[serde(default, deserialize_with = "null_data")]
    pub data: Vec<Record>,
    #[serde(default)]
    pub more: bool,
}

fn null_data<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<Record>, D::Error> {
    Ok(Option::<Vec<Record>>::deserialize(d)?.unwrap_or_default())
}

impl DataQuery {
    pub fn parse(bytes: &[u8]) -> anyhow::Result<Self> {
        anyhow::ensure!(bytes.len() <= 2 * 1024 * 1024, "response too large");
        let response: Self = serde_json::from_slice(bytes)?;
        anyhow::ensure!(!response.head.fields.is_empty(), "missing fields");
        let mut names = std::collections::HashSet::new();
        for field in &response.head.fields {
            anyhow::ensure!(
                !field.name.is_empty() && names.insert(&field.name),
                "invalid field schema"
            );
        }
        for row in &response.data {
            anyhow::ensure!(
                row.vals.len() == response.head.fields.len(),
                "record width mismatch"
            );
        }
        Ok(response)
    }

    /// The caller must explicitly supply the logger clock's fixed UTC offset.
    /// No implicit use of server timezone or daylight-saving assumptions.
    pub fn timestamp(record: &Record, offset: FixedOffset) -> anyhow::Result<DateTime<Utc>> {
        if let Ok(time) = DateTime::parse_from_rfc3339(&record.time) {
            return Ok(time.with_timezone(&Utc));
        }
        let time = NaiveDateTime::parse_from_str(&record.time, "%Y-%m-%dT%H:%M:%S%.f")?;
        Ok(time
            .and_local_timezone(offset)
            .single()
            .ok_or_else(|| anyhow::anyhow!("invalid logger time"))?
            .with_timezone(&Utc))
    }

    pub fn numeric(&self, row: &Record, field: &str, unit: &str) -> anyhow::Result<f64> {
        let index = self
            .head
            .fields
            .iter()
            .position(|f| f.name == field && f.units.as_deref() == Some(unit))
            .ok_or_else(|| anyhow::anyhow!("field or unit mismatch"))?;
        row.vals
            .get(index)
            .and_then(|v| v.as_f64().or_else(|| v.as_str()?.parse::<f64>().ok()))
            .filter(|v| v.is_finite())
            .ok_or_else(|| anyhow::anyhow!("non-numeric measurement"))
    }
}

/// since-record is inclusive. Cursor must be saved only after durable ingestion.
pub fn query(table: &str, next: Option<u64>) -> anyhow::Result<String> {
    anyhow::ensure!(
        !table.is_empty()
            && table.len() <= 64
            && table
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_'),
        "invalid table name"
    );
    let (mode, p1) = match next {
        Some(n) => ("since-record", n),
        None => ("most-recent", 1),
    };
    Ok(format!(
        "/?command=DataQuery&uri=dl:{table}&mode={mode}&p1={p1}&format=json"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_numeric_record_and_clock() {
        let response = DataQuery::parse(
            br#"{"head":{"fields":[{"name":"BattV_Avg","units":"V"}]},"data":[{"time":"2026-12-09T10:00:00","no":42,"vals":[12.6]}],"more":false}"#,
        )
        .unwrap();
        let row = &response.data[0];
        assert_eq!(row.no, Some(42));
        assert_eq!(response.numeric(row, "BattV_Avg", "V").unwrap(), 12.6);
        assert!(response.numeric(row, "BattV_Avg", "mV").is_err());
        let offset = FixedOffset::east_opt(3600).unwrap();
        assert_eq!(
            DataQuery::timestamp(row, offset).unwrap().to_rfc3339(),
            "2026-12-09T09:00:00+00:00"
        );
    }

    #[test]
    fn supports_missing_record_number_null_data_and_numeric_strings() {
        let response = DataQuery::parse(
            br#"{"head":{"fields":[{"name":"x","units":"V"}]},"data":[{"time":"2026-12-09T10:00:00","vals":["12.6"]}]}"#,
        )
        .unwrap();
        assert_eq!(response.data[0].no, None);
        assert_eq!(response.numeric(&response.data[0], "x", "V").unwrap(), 12.6);
        let empty = DataQuery::parse(
            br#"{"head":{"fields":[{"name":"x","units":null}]},"data":null}"#,
        )
        .unwrap();
        assert!(empty.data.is_empty());
    }

    #[test]
    fn rejects_wrong_width_and_query_injection() {
        assert!(DataQuery::parse(
            br#"{"head":{"fields":[{"name":"x"}]},"data":[{"time":"x","no":1,"vals":[]}]}"#
        )
        .is_err());
        assert!(query("x&mode=foo", None).is_err());
        assert!(query("Table1", Some(43)).unwrap().contains("p1=43"));
    }
}
