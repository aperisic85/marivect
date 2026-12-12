use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiscoveryRequest {
    pub endpoint: String,
    pub username: String,
    pub password: String,
    pub timeout_seconds: i32,
    pub pull: Option<(Option<u64>, i32)>,
    pub table: Option<String>,
}

impl DiscoveryRequest {
    pub fn valid(&self) -> bool {
        crate::campbell_http::parse_endpoint(&self.endpoint).is_some()
            && (1..=30).contains(&self.timeout_seconds)
            && self
                .pull
                .is_none_or(|(_, n)| self.table.is_some() && (1..=1000).contains(&n))
            && self.username.len() <= 256
            && self.password.len() <= 1024
            && !self.username.contains(':')
            && !self.username.chars().any(char::is_control)
            && !self.password.chars().any(char::is_control)
            && (!self.username.is_empty() || self.password.is_empty())
            && self
                .table
                .as_ref()
                .is_none_or(|t| crate::campbell::query(t, None).is_ok())
    }
}
