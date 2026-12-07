//! The caller's IP address, for rate limiting.
//!
//! By default it's the TCP peer. Behind a reverse proxy every request comes
//! from the proxy, so per-IP limits would lock everyone out together: there,
//! set `TRUST_X_FORWARDED_FOR=true` and the last `X-Forwarded-For` entry (the
//! one our own proxy appended) is used. Never trust the header without a proxy
//! in front: any client could pick its own IP.

use std::net::{IpAddr, SocketAddr};

use axum::extract::{ConnectInfo, FromRef, FromRequestParts};
use axum::http::HeaderMap;
use axum::http::request::Parts;

use crate::http::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ClientIpSource {
    #[default]
    Peer,
    LastForwardedFor,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClientIp(pub IpAddr);

impl<S> FromRequestParts<S> for ClientIp
where
    ClientIpSource: FromRef<S>,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        // The extractor (not a raw extension lookup) also honours
        // MockConnectInfo, which tests use.
        let ConnectInfo(peer) = ConnectInfo::<SocketAddr>::from_request_parts(parts, state)
            .await
            .map_err(|_| {
                AppError::Internal("no peer address: serve with connect info".to_owned())
            })?;
        let peer = peer.ip();
        let ip = match ClientIpSource::from_ref(state) {
            ClientIpSource::Peer => peer,
            ClientIpSource::LastForwardedFor => last_forwarded_for(&parts.headers).unwrap_or(peer),
        };
        Ok(Self(ip))
    }
}

/// The rightmost entry across every `X-Forwarded-For` header.
fn last_forwarded_for(headers: &HeaderMap) -> Option<IpAddr> {
    headers
        .get_all("x-forwarded-for")
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .next_back()
        .and_then(|entry| entry.trim().parse().ok())
}
