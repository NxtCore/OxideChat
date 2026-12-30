use std::time::Duration;

use futures_util::StreamExt as _;
use reqwest::{
	Client, StatusCode,
	header::{ACCEPT_ENCODING, CACHE_CONTROL, CONTENT_ENCODING, CONTENT_LENGTH},
};
use tokio::time::timeout;
use url::Url;

use super::policy::{Failure, Manifest, Result, canonical_origin, sha256_hex, valid_digest};

pub(crate) const MAX_MANIFEST_BYTES: usize = 64 * 1024;
pub(crate) const MAX_PACKAGE_BYTES: usize = 50 * 1024 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const MANIFEST_TIMEOUT: Duration = Duration::from_secs(10);
const PACKAGE_TIMEOUT: Duration = Duration::from_mins(15);
const STALL_TIMEOUT: Duration = Duration::from_secs(30);

pub(crate) async fn manifest(server: &str, attempt: Option<u64>) -> Result<Manifest> {
	let url = endpoint(server, "interface.json")?;
	let bytes = download(&url, server, MAX_MANIFEST_BYTES, MANIFEST_TIMEOUT, attempt).await?;
	let found: Manifest = serde_json::from_slice(&bytes).map_err(|_| Failure::Unsupported)?;
	found.validate()?;
	Ok(found)
}

pub(crate) async fn package(server: &str, sha256: &str, attempt: Option<u64>) -> Result<Vec<u8>> {
	if !valid_digest(sha256) {
		return Err(Failure::Invalid);
	}
	let url = endpoint(server, "interface.nshpkg")?;
	let bytes = download(&url, server, MAX_PACKAGE_BYTES, PACKAGE_TIMEOUT, attempt).await?;
	if sha256_hex(&bytes) != sha256 {
		return Err(Failure::Damaged);
	}
	Ok(bytes)
}

fn endpoint(server: &str, name: &str) -> Result<Url> {
	if canonical_origin(server).as_deref() != Some(server) {
		return Err(Failure::Invalid);
	}
	let mut url = Url::parse(server).map_err(|_| Failure::Invalid)?;
	url.set_path(&format!("/app/{name}"));
	url.set_query(None);
	url.set_fragment(None);
	Ok(url)
}

async fn download(url: &Url, server: &str, maximum: usize, duration: Duration, attempt: Option<u64>) -> Result<Vec<u8>> {
	match timeout(duration, download_inner(url, server, maximum, duration, attempt)).await {
		Ok(result) => result,
		Err(_) => Err(Failure::Unreachable),
	}
}

async fn download_inner(url: &Url, server: &str, maximum: usize, duration: Duration, attempt: Option<u64>) -> Result<Vec<u8>> {
	if stale(attempt) {
		return Err(Failure::Stale);
	}
	let client = Client::builder()
		.redirect(reqwest::redirect::Policy::none())
		.cookie_store(false)
		.no_proxy()
		.no_gzip()
		.no_brotli()
		.no_deflate()
		.no_zstd()
		.connect_timeout(CONNECT_TIMEOUT)
		.read_timeout(STALL_TIMEOUT)
		.timeout(duration)
		.build()
		.map_err(|_| Failure::Unreachable)?;
	let response = client
		.get(url.clone())
		.header(ACCEPT_ENCODING, "identity")
		.header(CACHE_CONTROL, "no-store")
		.send()
		.await
		.map_err(|_| Failure::Unreachable)?;
	if stale(attempt) {
		return Err(Failure::Stale);
	}
	if response.status() == StatusCode::NOT_FOUND {
		return Err(Failure::Unsupported);
	}
	if response.status() != StatusCode::OK
		|| response.url().origin().ascii_serialization() != server
		|| response.url().path() != url.path()
		|| response.url().query().is_some()
		|| response.url().fragment().is_some()
	{
		return Err(Failure::Unreachable);
	}
	if response.headers().get(CONTENT_ENCODING).is_some_and(|value| value.to_str().ok() != Some("identity")) {
		return Err(Failure::Damaged);
	}
	if let Some(value) = response.headers().get(CONTENT_LENGTH) {
		let announced = value.to_str().ok().and_then(|text| text.parse::<usize>().ok()).ok_or(Failure::Damaged)?;
		if announced > maximum {
			return Err(Failure::Damaged);
		}
	}
	let mut stream = response.bytes_stream();
	let mut bytes = Vec::new();
	while let Some(chunk) = stream.next().await {
		if stale(attempt) {
			return Err(Failure::Stale);
		}
		let chunk = chunk.map_err(|_| Failure::Unreachable)?;
		let length = bytes.len().checked_add(chunk.len()).ok_or(Failure::Damaged)?;
		if length > maximum {
			return Err(Failure::Damaged);
		}
		bytes.try_reserve(chunk.len()).map_err(|_| Failure::Damaged)?;
		bytes.extend_from_slice(&chunk);
	}
	if stale(attempt) {
		return Err(Failure::Stale);
	}
	Ok(bytes)
}

fn stale(attempt: Option<u64>) -> bool {
	attempt.is_some_and(super::is_stale)
}
