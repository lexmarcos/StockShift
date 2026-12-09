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
            ClientIpSource::LastForwardedFor => forwarded_or_peer(&parts.headers, peer),
        };
        Ok(Self(ip))
    }
}

/// Longest prefix of an invalid entry that reaches the log: the header is
/// client-influenced and may be huge.
const LOGGED_ENTRY_CHARS: usize = 64;

/// The last `X-Forwarded-For` entry, or the peer when there is none or it
/// isn't an IP. An invalid entry means the proxy in front isn't setting the
/// header as we expect (or isn't there): warn, so it doesn't go unnoticed
/// that every such client now shares the proxy's limit.
fn forwarded_or_peer(headers: &HeaderMap, peer: IpAddr) -> IpAddr {
    let Some(entry) = last_forwarded_for(headers) else {
        return peer;
    };
    match entry.parse() {
        Ok(ip) => ip,
        Err(_) => {
            let shown: String = entry.chars().take(LOGGED_ENTRY_CHARS).collect();
            tracing::warn!(
                entry = %shown,
                entry_len = entry.len(),
                %peer,
                "invalid X-Forwarded-For entry; using the TCP peer as client IP"
            );
            peer
        }
    }
}

/// The rightmost entry, trimmed: the end of the last `X-Forwarded-For`
/// header, where our proxy appends. Read lossily, so a header that isn't
/// visible ASCII is an invalid entry rather than skipped (skipping would
/// fall back to an earlier, client-written header).
fn last_forwarded_for(headers: &HeaderMap) -> Option<String> {
    let last = headers.get_all("x-forwarded-for").iter().next_back()?;
    let text = String::from_utf8_lossy(last.as_bytes());
    let entry = text.rsplit(',').next().unwrap_or_default();
    Some(entry.trim().to_owned())
}
