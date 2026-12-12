use crate::ApiError;
use axum::http::StatusCode;
use ring::{
    aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM},
    rand::{SecureRandom, SystemRandom},
};
use uuid::Uuid;

fn error() -> ApiError {
    ApiError(StatusCode::SERVICE_UNAVAILABLE, "credential_error")
}
fn key(hex: &str) -> Result<LessSafeKey, ApiError> {
    if hex.len() != 64 || !hex.is_ascii() {
        return Err(error());
    }
    let mut bytes = [0; 32];
    for (i, b) in bytes.iter_mut().enumerate() {
        *b = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).map_err(|_| error())?;
    }
    Ok(LessSafeKey::new(
        UnboundKey::new(&AES_256_GCM, &bytes).map_err(|_| error())?,
    ))
}
pub struct Vault(LessSafeKey, String);
impl Vault {
    pub fn new(t: Uuid, d: Uuid, endpoint: &str) -> Result<Self, ApiError> {
        Ok(Self(
            key(&std::env::var("MARIVECT_KEY").map_err(|_| error())?)?,
            format!("campbell:v1:{t}:{d}:{endpoint}"),
        ))
    }
    pub fn seal(&self, user: &str, password: &str) -> Result<Vec<u8>, ApiError> {
        let mut nonce = [0; 12];
        SystemRandom::new().fill(&mut nonce).map_err(|_| error())?;
        let mut body = serde_json::to_vec(&(user, password)).map_err(|_| error())?;
        self.0
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(nonce),
                Aad::from(self.1.as_bytes()),
                &mut body,
            )
            .map_err(|_| error())?;
        let mut out = nonce.to_vec();
        out.extend(body);
        Ok(out)
    }
    pub fn open(&self, mut blob: Vec<u8>) -> Result<(String, String), ApiError> {
        if blob.len() < 28 {
            return Err(error());
        }
        let (nonce, body) = blob.split_at_mut(12);
        let plain = self
            .0
            .open_in_place(
                Nonce::try_assume_unique_for_key(nonce).map_err(|_| error())?,
                Aad::from(self.1.as_bytes()),
                body,
            )
            .map_err(|_| error())?;
        serde_json::from_slice(plain).map_err(|_| error())
    }
}
#[test]
fn bound_and_authenticated() {
    let mut v = Vault(key(&"12".repeat(32)).unwrap(), "a".into());
    let mut b = v.seal("anonymous", "").unwrap();
    assert_eq!(v.open(b.clone()).unwrap(), ("anonymous".into(), "".into()));
    assert_ne!(b, v.seal("anonymous", "").unwrap());
    v.1 = "b".into();
    assert!(v.open(b.clone()).is_err());
    v.1 = "a".into();
    b[15] ^= 1;
    assert!(v.open(b).is_err());
}
