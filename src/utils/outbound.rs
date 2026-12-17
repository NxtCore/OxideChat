//! Guards requests to addresses an admin entered, such as sign-in providers.
//!
//! The address is resolved once, checked, and the client is pinned to the checked addresses, so a changing
//! DNS answer cannot redirect the request afterwards. Redirects are never followed.
//! Link-local and metadata addresses are always refused. Private and loopback addresses and plain `http`
//! need `OIDC_ALLOW_PRIVATE_HOSTS=true`.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

/// Why an outbound request was refused.
#[derive(Debug, thiserror::Error)]
pub enum OutboundError {
	#[error("the address is not a valid https URL")]
	InvalidUrl,
	#[error("the host could not be resolved")]
	Lookup,
	#[error("the host resolves to an address that is not allowed")]
	Blocked,
	#[error("the HTTP client could not be built: {0}")]
	Client(#[from] reqwest::Error),
}

/// Whether admin-entered addresses may point at private networks and use plain `http` (`OIDC_ALLOW_PRIVATE_HOSTS=true`).
#[must_use]
pub fn private_hosts_allowed() -> bool {
	std::env::var("OIDC_ALLOW_PRIVATE_HOSTS").is_ok_and(|value| value == "true")
}

fn is_private_v4(ip: Ipv4Addr) -> bool {
	let [a, b, c, _] = ip.octets();
	ip.is_loopback() || ip.is_private() || (a == 100 && b & 0xc0 == 64) || (a == 192 && b == 0 && c == 0) || (a == 198 && b & 0xfe == 18)
}

fn is_allowed_v4(ip: Ipv4Addr, allow_private: bool) -> bool {
	let first = ip.octets()[0];
	!(first == 0 || first >= 224 || ip.is_link_local()) && (allow_private || !is_private_v4(ip))
}

fn embedded_v4(ip: Ipv6Addr) -> Option<Ipv4Addr> {
	let segments = ip.segments();
	let from = |high: u16, low: u16| Ipv4Addr::from((u32::from(high) << 16) | u32::from(low));
	if segments[0] == 0x2002 {
		return Some(from(segments[1], segments[2]));
	}
	if segments[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
		return Some(from(segments[6], segments[7]));
	}
	ip.to_ipv4()
}

/// Why a response body could not be read.
#[derive(Debug, thiserror::Error)]
pub enum BodyError {
	#[error("the response is larger than {0} bytes")]
	TooLarge(usize),
	#[error("the response could not be read: {0}")]
	Read(reqwest::Error),
}

/// Reads a response body and stops as soon as it grows past `limit` bytes, so a remote server
/// cannot make the process buffer an endless answer.
///
/// # Errors
///
/// Returns an error when the body is larger than `limit` or the connection fails; the error never
/// contains the request URL.
pub async fn read_limited(response: reqwest::Response, limit: usize) -> Result<Vec<u8>, BodyError> {
	use futures_util::StreamExt;

	let declared = usize::try_from(response.content_length().unwrap_or(0)).unwrap_or(usize::MAX);
	if declared > limit {
		return Err(BodyError::TooLarge(limit));
	}
	let mut body = Vec::with_capacity(declared);
	let mut stream = response.bytes_stream();
	while let Some(chunk) = stream.next().await {
		let chunk = chunk.map_err(|error| BodyError::Read(error.without_url()))?;
		if body.len().saturating_add(chunk.len()) > limit {
			return Err(BodyError::TooLarge(limit));
		}
		body.extend_from_slice(&chunk);
	}
	Ok(body)
}

/// Whether two URLs share scheme, host and port. URLs that cannot be parsed never match.
#[must_use]
pub fn same_origin(first: &str, second: &str) -> bool {
	match (reqwest::Url::parse(first), reqwest::Url::parse(second)) {
		(Ok(first), Ok(second)) => first.origin().is_tuple() && first.origin() == second.origin(),
		_ => false,
	}
}

/// Whether the address may be contacted.
///
/// IPv6 addresses that carry an IPv4 address (mapped, compatible, 6to4, NAT64) are judged by that address,
/// and Teredo is always refused because its real target cannot be read from the address.
#[must_use]
pub fn is_allowed_ip(ip: IpAddr, allow_private: bool) -> bool {
	match ip {
		IpAddr::V4(v4) => is_allowed_v4(v4, allow_private),
		IpAddr::V6(v6) => {
			if v6.is_loopback() {
				return allow_private;
			}
			if let Some(v4) = embedded_v4(v6) {
				return is_allowed_v4(v4, allow_private);
			}
			let segments = v6.segments();
			let link_local = segments[0] & 0xffc0 == 0xfe80;
			let teredo = segments[0] == 0x2001 && segments[1] == 0;
			let unique_local = segments[0] & 0xfe00 == 0xfc00;
			!(v6.is_unspecified() || v6.is_multicast() || link_local || teredo) && (allow_private || !unique_local)
		}
	}
}

async fn resolve_and_validate_url(url: &str, allow_private: bool) -> Result<(reqwest::Url, String, Vec<SocketAddr>), OutboundError> {
	let url = reqwest::Url::parse(url).map_err(|_| OutboundError::InvalidUrl)?;
	if url.scheme() != "https" && !(allow_private && url.scheme() == "http") {
		return Err(OutboundError::InvalidUrl);
	}
	let host = url.host_str().ok_or(OutboundError::InvalidUrl)?.trim_matches(['[', ']']).to_string();
	let port = url.port_or_known_default().ok_or(OutboundError::InvalidUrl)?;
	let addresses: Vec<SocketAddr> = tokio::time::timeout(REQUEST_TIMEOUT, tokio::net::lookup_host((host.as_str(), port)))
		.await
		.map_err(|_| OutboundError::Lookup)?
		.map_err(|_| OutboundError::Lookup)?
		.collect();
	if addresses.is_empty() || addresses.iter().any(|address| !is_allowed_ip(address.ip(), allow_private)) {
		return Err(OutboundError::Blocked);
	}
	Ok((url, host, addresses))
}

/// Validates an outbound URL against scheme, DNS resolution, and IP allowlist rules.
///
/// Link-local and metadata addresses are always refused. Private and loopback addresses
/// and plain `http` are only allowed when `OIDC_ALLOW_PRIVATE_HOSTS=true`.
///
/// # Errors
///
/// Returns an error when the URL is not allowed, cannot be resolved, or resolves to a blocked address.
pub async fn validate_outbound_url(url: &str) -> Result<reqwest::Url, OutboundError> {
	validate_outbound_url_with_policy(url, private_hosts_allowed()).await
}

pub(crate) async fn validate_outbound_url_with_policy(url: &str, allow_private: bool) -> Result<reqwest::Url, OutboundError> {
	let (url, _, _) = resolve_and_validate_url(url, allow_private).await?;
	Ok(url)
}

/// Builds a client that can only reach the checked addresses of `url`.
///
/// # Errors
///
/// Returns an error when the URL is not allowed, cannot be resolved or resolves to a blocked address.
pub async fn guarded_client(url: &str) -> Result<(reqwest::Client, reqwest::Url), OutboundError> {
	guarded_client_with_timeout(url, REQUEST_TIMEOUT).await
}

/// Builds a client with a custom request timeout that can only reach the checked addresses of `url`.
///
/// # Errors
///
/// Returns an error when the URL is not allowed, cannot be resolved or resolves to a blocked address.
pub async fn guarded_client_with_timeout(url: &str, timeout: Duration) -> Result<(reqwest::Client, reqwest::Url), OutboundError> {
	guarded_client_with_options(url, timeout, private_hosts_allowed()).await
}

pub(crate) async fn guarded_client_with_options(url: &str, timeout: Duration, allow_private: bool) -> Result<(reqwest::Client, reqwest::Url), OutboundError> {
	let (url, host, addresses) = resolve_and_validate_url(url, allow_private).await?;
	let client = reqwest::Client::builder()
		.redirect(reqwest::redirect::Policy::none())
		.timeout(timeout)
		.user_agent("OxideChat")
		.resolve_to_addrs(&host, &addresses)
		.build()?;
	Ok((client, url))
}

#[cfg(test)]
mod tests {
	use super::{OutboundError, validate_outbound_url_with_policy};

	#[tokio::test]
	async fn validate_outbound_url_enforces_private_and_link_local_policy() {
		// Default (allow_private = false): rejects loopback, private, link-local, and plain http.
		assert!(matches!(validate_outbound_url_with_policy("http://127.0.0.1:8080/v1", false).await, Err(OutboundError::InvalidUrl)));
		assert!(matches!(validate_outbound_url_with_policy("https://127.0.0.1:8080/v1", false).await, Err(OutboundError::Blocked)));
		assert!(matches!(validate_outbound_url_with_policy("https://10.0.0.5/v1", false).await, Err(OutboundError::Blocked)));
		assert!(matches!(validate_outbound_url_with_policy("https://169.254.169.254/latest", false).await, Err(OutboundError::Blocked)));
		assert!(matches!(validate_outbound_url_with_policy("https://[fe80::1]/v1", false).await, Err(OutboundError::Blocked)));

		// allow_private = true: allows loopback and private http/https, but still blocks link-local/metadata.
		assert!(validate_outbound_url_with_policy("http://127.0.0.1:8080/v1", true).await.is_ok());
		assert!(validate_outbound_url_with_policy("http://10.0.0.5/v1", true).await.is_ok());
		assert!(matches!(validate_outbound_url_with_policy("http://169.254.169.254/latest", true).await, Err(OutboundError::Blocked)));
		assert!(matches!(validate_outbound_url_with_policy("https://[fe80::1]/v1", true).await, Err(OutboundError::Blocked)));
	}
}
