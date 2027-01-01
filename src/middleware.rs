use crate::types::{JobState, RequestContext};
use crate::utils::auth::find_session;
use crate::utils::rate_limit;
use crate::utils::response::{ErrorBuilder, ErrorCode};
use axum::{
	extract::{ConnectInfo, MatchedPath, Request, State},
	http::{HeaderMap, HeaderName, HeaderValue, Method, header},
	middleware::Next,
	response::Response,
};
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, LazyLock};
use tower_cookies::Cookies;
use tower_http::cors::{AllowOrigin, CorsLayer};

/// An IPv4 or IPv6 CIDR range (or single host IP) used to match trusted reverse proxies.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct IpNet {
	network: IpAddr,
	prefix_len: u8,
}

impl IpNet {
	fn parse(text: &str) -> Option<Self> {
		let text = text.trim();
		if text.is_empty() {
			return None;
		}
		if let Some((ip_str, prefix_str)) = text.split_once('/') {
			let ip: IpAddr = ip_str.trim().parse().ok()?;
			let prefix_len: u8 = prefix_str.trim().parse().ok()?;
			let max_prefix = match ip {
				IpAddr::V4(_) => 32,
				IpAddr::V6(_) => 128,
			};
			if prefix_len > max_prefix {
				return None;
			}
			Some(Self { network: ip, prefix_len })
		} else {
			let ip: IpAddr = text.parse().ok()?;
			let prefix_len = match ip {
				IpAddr::V4(_) => 32,
				IpAddr::V6(_) => 128,
			};
			Some(Self { network: ip, prefix_len })
		}
	}

	fn contains(&self, ip: IpAddr) -> bool {
		match (self.network, ip) {
			(IpAddr::V4(net), IpAddr::V4(candidate)) => {
				if self.prefix_len == 0 {
					return true;
				}
				let mask = u32::MAX << (32 - u32::from(self.prefix_len));
				(u32::from(net) & mask) == (u32::from(candidate) & mask)
			}
			(IpAddr::V6(net), IpAddr::V6(candidate)) => {
				if self.prefix_len == 0 {
					return true;
				}
				let mask = u128::MAX << (128 - u32::from(self.prefix_len));
				(u128::from(net) & mask) == (u128::from(candidate) & mask)
			}
			(IpAddr::V4(_), IpAddr::V6(candidate)) => candidate.to_ipv4_mapped().is_some_and(|v4| self.contains(IpAddr::V4(v4))),
			(IpAddr::V6(_), IpAddr::V4(candidate)) => self.contains(IpAddr::V6(candidate.to_ipv6_mapped())),
		}
	}
}

/// Trusted reverse proxy policy parsed once from `TRUST_PROXY` and `TRUSTED_PROXIES`.
#[derive(Debug, Clone)]
pub(crate) struct ProxyTrust {
	trust_loopback: bool,
	cidrs: Vec<IpNet>,
}

impl ProxyTrust {
	pub(crate) fn from_config(trust_proxy: bool, trusted_proxies: &str) -> Self {
		let cidrs = trusted_proxies
			.split(',')
			.map(str::trim)
			.filter(|entry| !entry.is_empty())
			.filter_map(|entry| {
				let network = IpNet::parse(entry);
				if network.is_none() {
					tracing::warn!(entry, "Ignoring invalid TRUSTED_PROXIES entry");
				}
				network
			})
			.collect();
		Self {
			trust_loopback: trust_proxy,
			cidrs,
		}
	}

	fn is_trusted(&self, ip: IpAddr) -> bool {
		let is_loopback = match ip {
			IpAddr::V4(v4) => v4.is_loopback(),
			IpAddr::V6(v6) => v6.is_loopback() || v6.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback()),
		};
		(self.trust_loopback && is_loopback) || self.cidrs.iter().any(|cidr| cidr.contains(ip))
	}

	/// Resolves the client IP from `peer` and `X-Forwarded-For` right-to-left.
	///
	/// Only inspects `X-Forwarded-For` when `peer` is a trusted proxy. Strips trusted proxy hops
	/// from right to left and returns the first untrusted valid IP address, falling back to `peer`
	/// when the header is missing, malformed, or contains only trusted proxy addresses.
	#[must_use]
	pub(crate) fn resolve_client_ip(&self, peer: IpAddr, headers: &HeaderMap) -> IpAddr {
		let peer = peer.to_canonical();
		if !self.is_trusted(peer) {
			return peer;
		}
		for value in headers.get_all("x-forwarded-for").iter().rev() {
			let Ok(header_str) = value.to_str() else {
				return peer;
			};
			for token in header_str.rsplit(',') {
				let Some(ip) = parse_forwarded_ip(token.trim()) else {
					return peer;
				};
				if !self.is_trusted(ip) {
					return ip.to_canonical();
				}
			}
		}
		peer
	}
}

/// Reads one `X-Forwarded-For` entry, which some proxies send with a port (`1.2.3.4:5678`, `[::1]:80`) or in brackets.
fn parse_forwarded_ip(entry: &str) -> Option<IpAddr> {
	entry
		.parse::<IpAddr>()
		.ok()
		.or_else(|| entry.parse::<SocketAddr>().ok().map(|addr| addr.ip()))
		.or_else(|| entry.strip_prefix('[')?.strip_suffix(']')?.parse().ok())
}

static PROXY_TRUST: LazyLock<ProxyTrust> = LazyLock::new(|| {
	let trust_proxy = std::env::var("TRUST_PROXY").is_ok_and(|value| value == "true");
	let trusted_proxies = std::env::var("TRUSTED_PROXIES").unwrap_or_default();
	ProxyTrust::from_config(trust_proxy, &trusted_proxies)
});

/// Loads the session and its user once, makes them available to downstream handlers and runs them in the user's language.
/// Refuses routes the session's client may not use.
pub async fn load_current_user(
	State(state): State<Arc<JobState>>,
	cookies: Cookies,
	mut request: Request,
	next: Next,
) -> Response {
	let (session, user, language) = match find_session(&state.db, request.headers(), &cookies).await {
		Some((session, user, language)) => (Some(session), Some(user), language),
		None => (None, None, None),
	};
	if let Some(session) = &session {
		let route = request.extensions().get::<MatchedPath>().map_or("", MatchedPath::as_str);
		if !session.client.may_call(request.method(), route) {
			return ErrorBuilder::new(ErrorCode::InsufficientPermissions).build();
		}
	}
	request.extensions_mut().insert(RequestContext { user, session });
	match language {
		Some(language) => language.scope(next.run(request)).await,
		None => next.run(request).await,
	}
}

/// Resolves the client IP for a known TCP peer address, honoring `X-Forwarded-For` right-to-left
/// only when the peer is a trusted proxy (`TRUSTED_PROXIES` or loopback with `TRUST_PROXY=true`).
#[must_use]
pub fn client_ip_for_peer(peer: IpAddr, headers: &HeaderMap) -> IpAddr {
	PROXY_TRUST.resolve_client_ip(peer, headers)
}

/// Returns the client IP, honoring `X-Forwarded-For` right-to-left only when the direct peer
/// is a trusted proxy (`TRUSTED_PROXIES` or loopback with `TRUST_PROXY=true`).
#[must_use]
pub fn client_ip(request: &Request) -> String {
	request
		.extensions()
		.get::<ConnectInfo<SocketAddr>>()
		.map(|connect_info| client_ip_for_peer(connect_info.0.ip(), request.headers()).to_string())
		.unwrap_or_else(|| "unknown".to_string())
}

/// Rate limits pre-authentication routes (login, register, setup, OAuth) per client IP.
pub async fn rate_limit(request: Request, next: Next) -> Response {
	let key = format!("auth:ip:{}", client_ip(&request));
	if !rate_limit::global().allow(&key, rate_limit::auth_ip_limit(), rate_limit::RATE_LIMIT_WINDOW).await {
		return ErrorBuilder::new(ErrorCode::TooManyRequests).build();
	}
	next.run(request).await
}

/// Attaches baseline security headers to every response.
pub async fn security_headers(request: Request, next: Next) -> Response {
	let mut response = next.run(request).await;
	let headers = response.headers_mut();
	headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
	headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
	headers.insert(
		HeaderName::from_static("referrer-policy"),
		HeaderValue::from_static("strict-origin-when-cross-origin"),
	);
	headers
		.entry(header::CONTENT_SECURITY_POLICY)
		.or_insert(HeaderValue::from_static("default-src 'none'; frame-ancestors 'none'"));
	response
}

/// Builds the CORS layer, allowing credentialed cross-origin requests only from `BASE_URL`.
///
/// Falls back to an empty origin list (same-origin only, no CORS headers emitted) when
/// `BASE_URL` is unset or cannot be parsed into scheme and host.
pub fn cors_layer() -> CorsLayer {
	let allowed_origin = std::env::var("BASE_URL").ok().and_then(|base_url| {
		let uri = base_url.parse::<axum::http::Uri>().ok()?;
		let scheme = uri.scheme_str()?;
		let authority = uri.authority()?;
		HeaderValue::from_str(&format!("{scheme}://{authority}")).ok()
	});
	let allow_origin = match allowed_origin {
		Some(origin) => AllowOrigin::list([origin]),
		None => AllowOrigin::list(Vec::new()),
	};
	CorsLayer::new()
		.allow_origin(allow_origin)
		.allow_credentials(true)
		.allow_methods([
			Method::GET,
			Method::POST,
			Method::PUT,
			Method::PATCH,
			Method::DELETE,
			Method::OPTIONS,
		])
		.allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION])
		.expose_headers([
			HeaderName::from_static("x-ratelimit-limit-requests"),
			HeaderName::from_static("x-ratelimit-remaining-requests"),
			HeaderName::from_static("x-ratelimit-reset-requests"),
			HeaderName::from_static("x-ratelimit-limit-tokens"),
			HeaderName::from_static("x-ratelimit-remaining-tokens"),
			HeaderName::from_static("x-ratelimit-reset-tokens"),
			HeaderName::from_static("retry-after"),
			HeaderName::from_static("x-oxide-concurrent-limit"),
			HeaderName::from_static("x-oxide-concurrent-remaining"),
		])
}
