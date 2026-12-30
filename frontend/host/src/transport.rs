use std::{
	sync::{
		Arc, LazyLock, OnceLock,
		atomic::{AtomicU32, AtomicU64, Ordering},
	},
	time::{Duration, SystemTime},
};

use arc_swap::{ArcSwap, ArcSwapOption};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use bytes::Bytes;
use nsh_core::element::module;
use reqwest::cookie::{CookieStore, Jar};
use thiserror::Error;
use tokio::sync::{Notify, OnceCell, mpsc, oneshot};

use crate::saved_session::{SESSION_COOKIE, SavedSession, SessionKeeper, fingerprint, system_entry, unix_seconds};

const MAX_READ_BYTES: u32 = 256 * 1024;
const COMMAND_CHANNEL_CAPACITY: usize = 4;
const IDLE_ACTOR_TIMEOUT: Duration = Duration::from_secs(300);
/// Answers 401 when the server does not know the session any more.
const ACCOUNT_PATH: &str = "/api/v1/users/@me";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
const HOST_HEADERS: &[&str] = &[
	"connection",
	"content-length",
	"cookie",
	"host",
	"keep-alive",
	"origin",
	"referer",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
enum TransportError {
	#[error("transport: invalid request")]
	InvalidRequest,
	#[error("transport: invalid URL")]
	InvalidUrl,
	#[error("transport: invalid method")]
	InvalidMethod,
	#[error("transport: invalid body")]
	InvalidBody,
	#[error("transport: unsupported scheme")]
	UnsupportedScheme,
	#[error("transport: URL credentials not allowed")]
	UrlCredentials,
	#[error("transport: no active origin")]
	NoOrigin,
	#[error("transport: origin not allowed")]
	OriginNotAllowed,
	#[error("transport: unknown handle")]
	UnknownHandle,
	#[error("transport: call meta first")]
	NotSent,
	#[error("transport: request already sending")]
	AlreadySending,
	#[error("transport: request already sent")]
	AlreadySent,
	#[error("transport: request still sending")]
	StillSending,
	#[error("transport: request closed")]
	Closed,
	#[error("transport: session cleared")]
	SessionCleared,
	#[error("transport: cancelled")]
	Cancelled,
	#[error("transport: request failed")]
	Failed,
	#[error("transport: redirect refused")]
	RedirectRefused,
	#[error("transport: body read failed")]
	BodyRead,
	#[error("transport: client build failed")]
	Client,
	#[error("transport: serialize failed")]
	Serialize,
}

type Result<T> = std::result::Result<T, TransportError>;

#[derive(serde::Deserialize)]
struct StartRequest {
	url: String,
	method: String,
	#[serde(default)]
	headers: Vec<(String, String)>,
	#[serde(default)]
	body: Option<String>,
	#[serde(default)]
	credentials: Option<String>,
}

#[derive(serde::Serialize)]
#[cfg_attr(test, derive(serde::Deserialize))]
struct StartResponse {
	handle: u32,
	epoch: u64,
}

#[derive(serde::Serialize)]
#[cfg_attr(test, derive(serde::Deserialize))]
struct MetaResponse {
	status: u16,
	status_text: String,
	headers: Vec<(String, String)>,
}

#[derive(serde::Serialize)]
#[cfg_attr(test, derive(serde::Deserialize))]
struct ReadResponse {
	done: bool,
	#[serde(skip_serializing_if = "Option::is_none")]
	data: Option<String>,
}

struct PendingRequest {
	url: url::Url,
	method: reqwest::Method,
	headers: Vec<(String, String)>,
	body: Option<Bytes>,
	/// The origin whose cookies go with the request, or `None` when it goes without.
	cookie_origin: Option<String>,
	epoch: u64,
	cancel: Arc<Notify>,
}

#[derive(Clone)]
struct SendingRequest {
	cancel: Arc<Notify>,
	epoch: u64,
}

#[derive(Clone)]
struct ActiveRequest {
	commands: mpsc::Sender<ReadCommand>,
	cancel: Arc<Notify>,
}

#[derive(Clone)]
enum RequestState {
	Pending(Arc<PendingRequest>),
	Sending(SendingRequest),
	Active(ActiveRequest),
}

impl RequestState {
	fn cancel(&self) {
		match self {
			Self::Pending(request) => request.cancel.notify_one(),
			Self::Sending(request) => request.cancel.notify_one(),
			Self::Active(request) => request.cancel.notify_one(),
		}
	}
}

struct ReadCommand {
	max_bytes: u32,
	reply: oneshot::Sender<Result<ReadResponse>>,
}

struct CookieState {
	origin: String,
	jar: Jar,
	/// Set once the saved sign-in is in the jar, or there is none.
	restored: OnceCell<()>,
}

type Requests = imbl::HashMap<u32, RequestState>;

struct TransportState {
	cookies: ArcSwapOption<CookieState>,
	requests: ArcSwap<Requests>,
	epoch: Arc<AtomicU64>,
	next_handle: AtomicU32,
	keeper: SessionKeeper,
}

impl TransportState {
	fn new(keeper: impl FnOnce(Arc<AtomicU64>) -> SessionKeeper) -> Self {
		let epoch = Arc::new(AtomicU64::new(0));
		Self {
			cookies: ArcSwapOption::empty(),
			requests: ArcSwap::default(),
			keeper: keeper(epoch.clone()),
			epoch,
			next_handle: AtomicU32::new(1),
		}
	}

	fn alloc_handle(&self) -> u32 {
		self.next_handle.fetch_add(1, Ordering::SeqCst)
	}

	fn epoch(&self) -> u64 {
		self.epoch.load(Ordering::SeqCst)
	}

	fn check_epoch(&self, epoch: u64) -> Result<()> {
		if self.epoch() == epoch { Ok(()) } else { Err(TransportError::SessionCleared) }
	}

	/// Changes the requests in one step. `change` runs again when another thread was faster, so it must only change the map.
	fn change_requests<T>(&self, change: impl Fn(&mut Requests) -> T) -> T {
		let mut current = self.requests.load();
		loop {
			let mut next = Requests::clone(&current);
			let result = change(&mut next);
			let previous = self.requests.compare_and_swap(&*current, Arc::new(next));
			if Arc::ptr_eq(&current, &previous) {
				return result;
			}
			current = previous;
		}
	}

	fn remove_request(&self, handle: u32) -> Option<RequestState> {
		if !self.requests.load().contains_key(&handle) {
			return None;
		}
		self.change_requests(|requests| requests.remove(&handle))
	}

	fn cookies_for(&self, origin: &str) -> Arc<CookieState> {
		let mut current = self.cookies.load();
		loop {
			if let Some(state) = current.as_ref()
				&& state.origin == origin
			{
				return state.clone();
			}
			let next = Arc::new(CookieState {
				origin: origin.to_owned(),
				jar: Jar::default(),
				restored: OnceCell::new(),
			});
			let previous = self.cookies.compare_and_swap(&*current, Some(next.clone()));
			if current.as_ref().map(Arc::as_ptr) == previous.as_ref().map(Arc::as_ptr) {
				return next;
			}
			current = previous;
		}
	}

	/// The cookies for `origin`, with the sign-in that was saved for it.
	async fn restored_cookies(&self, origin: &str) -> Result<Arc<CookieState>> {
		let cookies = self.cookies_for(origin);
		let url = parse_url(origin)?;
		cookies
			.restored
			.get_or_init(|| async {
				if let Some(line) = self.keeper.restore(origin).await {
					cookies.jar.add_cookie_str(&line, &url);
				}
			})
			.await;
		Ok(cookies)
	}
}

fn is_eligible_external_url(url: &url::Url) -> bool {
	if !url.username().is_empty() || url.password().is_some() {
		return false;
	}
	let host = url.host_str().unwrap_or_default().trim_end_matches('.').to_lowercase();
	let local = host == "localhost" || host == "127.0.0.1" || host.ends_with(".localhost") || host.ends_with(".local");
	match url.scheme() {
		"http" => local,
		"https" => local || host == "tweakcn.com",
		_ => false,
	}
}

fn pooled_client() -> Result<&'static reqwest::Client> {
	static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
	if let Some(client) = CLIENT.get() {
		return Ok(client);
	}
	let client = reqwest::Client::builder()
		.redirect(reqwest::redirect::Policy::none())
		.connect_timeout(CONNECT_TIMEOUT)
		.build()
		.map_err(|_| TransportError::Client)?;
	Ok(CLIENT.get_or_init(|| client))
}

/// Drops the headers a browser would not let a page set, which local services use to tell who is asking.
fn sanitize_request_headers(headers: &mut Vec<(String, String)>) {
	headers.retain(|(name, _)| {
		let name = name.trim().to_lowercase();
		!HOST_HEADERS.contains(&name.as_str()) && !name.starts_with("sec-") && !name.starts_with("proxy-")
	});
}

fn response_headers(headers: &reqwest::header::HeaderMap) -> Vec<(String, String)> {
	headers
		.iter()
		.filter(|(name, _)| **name != reqwest::header::SET_COOKIE)
		.filter_map(|(name, value)| Some((name.as_str().to_owned(), value.to_str().ok()?.to_owned())))
		.collect()
}

fn status_has_null_body(status: u16, method: &reqwest::Method) -> bool {
	matches!(status, 204 | 205 | 304) || method == reqwest::Method::HEAD
}

fn is_redirect_status(status: reqwest::StatusCode) -> bool {
	matches!(status.as_u16(), 301 | 302 | 303 | 307 | 308)
}

struct ResponseBody {
	response: reqwest::Response,
	buffer: Bytes,
	finished: bool,
	epoch: u64,
	cancel: Arc<Notify>,
}

impl ResponseBody {
	async fn read(&mut self, state: &TransportState, max_bytes: u32) -> Result<ReadResponse> {
		state.check_epoch(self.epoch)?;
		if self.buffer.is_empty() && !self.finished {
			let chunk = tokio::select! {
				chunk = self.response.chunk() => chunk,
				() = self.cancel.notified() => return Err(TransportError::Cancelled),
			};
			state.check_epoch(self.epoch)?;
			match chunk.map_err(|_| TransportError::BodyRead)? {
				Some(chunk) => self.buffer = chunk,
				None => self.finished = true,
			}
		}
		let length = self.buffer.len().min(max_bytes.min(MAX_READ_BYTES) as usize);
		let data = self.buffer.split_to(length);
		Ok(ReadResponse {
			done: data.is_empty() && self.finished,
			data: (!data.is_empty()).then(|| BASE64.encode(&data)),
		})
	}
}

/// Owns the body of one response and answers the reads of the interface, until the body ends, fails or nobody asks any more.
async fn serve_reads(state: Arc<TransportState>, handle: u32, mut body: ResponseBody, mut commands: mpsc::Receiver<ReadCommand>) {
	while let Ok(Some(command)) = tokio::time::timeout(IDLE_ACTOR_TIMEOUT, commands.recv()).await {
		let result = body.read(&state, command.max_bytes).await;
		let more = result.as_ref().is_ok_and(|read| !read.done);
		if !more {
			state.remove_request(handle);
			let _ = command.reply.send(result);
			return;
		}
		if command.reply.send(result).is_err() {
			break;
		}
	}
	state.remove_request(handle);
}

fn parse_url(text: &str) -> Result<url::Url> {
	let url = url::Url::parse(text).map_err(|_| TransportError::InvalidUrl)?;
	if !matches!(url.scheme(), "http" | "https") {
		return Err(TransportError::UnsupportedScheme);
	}
	if !url.username().is_empty() || url.password().is_some() {
		return Err(TransportError::UrlCredentials);
	}
	Ok(url)
}

fn do_start(state: &TransportState, origin: Option<String>, request_json: &str) -> Result<String> {
	let request: StartRequest = serde_json::from_str(request_json).map_err(|_| TransportError::InvalidRequest)?;
	let url = parse_url(&request.url)?;
	let origin = origin.ok_or(TransportError::NoOrigin)?;
	let same_origin = url.origin().ascii_serialization() == origin;
	if !same_origin && !is_eligible_external_url(&url) {
		return Err(TransportError::OriginNotAllowed);
	}
	let method = reqwest::Method::from_bytes(request.method.as_bytes()).map_err(|_| TransportError::InvalidMethod)?;
	let body = request
		.body
		.map(|body| BASE64.decode(body).map(Bytes::from))
		.transpose()
		.map_err(|_| TransportError::InvalidBody)?;
	let mut headers = request.headers;
	sanitize_request_headers(&mut headers);

	let handle = state.alloc_handle();
	let epoch = state.epoch();
	let pending = Arc::new(PendingRequest {
		url,
		method,
		headers,
		body,
		cookie_origin: (same_origin && request.credentials.as_deref() != Some("omit")).then_some(origin),
		epoch,
		cancel: Arc::new(Notify::new()),
	});
	state.change_requests(|requests| {
		requests.insert(handle, RequestState::Pending(pending.clone()));
	});
	serde_json::to_string(&StartResponse { handle, epoch }).map_err(|_| TransportError::Serialize)
}

fn begin_sending(state: &TransportState, handle: u32) -> Result<Arc<PendingRequest>> {
	state.change_requests(|requests| match requests.get(&handle) {
		Some(RequestState::Pending(pending)) => {
			let pending = pending.clone();
			requests.insert(
				handle,
				RequestState::Sending(SendingRequest {
					cancel: pending.cancel.clone(),
					epoch: pending.epoch,
				}),
			);
			Ok(pending)
		}
		Some(RequestState::Sending(_)) => Err(TransportError::AlreadySending),
		Some(RequestState::Active(_)) => Err(TransportError::AlreadySent),
		None => Err(TransportError::UnknownHandle),
	})
}

async fn do_meta(state: &Arc<TransportState>, handle: u32) -> Result<String> {
	let pending = begin_sending(state, handle)?;
	let result = match send(state, &pending).await {
		Ok(response) => activate(state, handle, &pending, response),
		Err(error) => Err(error),
	};
	if result.is_err() {
		state.remove_request(handle);
	}
	result
}

async fn send(state: &TransportState, pending: &PendingRequest) -> Result<reqwest::Response> {
	state.check_epoch(pending.epoch)?;
	let mut builder = pooled_client()?.request(pending.method.clone(), pending.url.clone());
	for (name, value) in &pending.headers {
		builder = builder.header(name, value);
	}
	let cookies = match &pending.cookie_origin {
		Some(origin) => Some(tokio::select! {
			cookies = state.restored_cookies(origin) => cookies?,
			() = pending.cancel.notified() => {
				state.check_epoch(pending.epoch)?;
				return Err(TransportError::Cancelled);
			}
		}),
		None => None,
	};
	state.check_epoch(pending.epoch)?;
	let sent = cookies.as_ref().and_then(|cookies| cookies.jar.cookies(&pending.url));
	if let Some(sent) = &sent {
		builder = builder.header(reqwest::header::COOKIE, sent);
	}
	if let Some(body) = &pending.body {
		builder = builder.body(body.clone());
	}
	let response = tokio::select! {
		result = builder.send() => result.map_err(|_| TransportError::Failed)?,
		() = pending.cancel.notified() => {
			state.check_epoch(pending.epoch)?;
			return Err(TransportError::Cancelled);
		}
	};
	if is_redirect_status(response.status()) {
		return Err(TransportError::RedirectRefused);
	}
	state.check_epoch(pending.epoch)?;
	if let Some(cookies) = cookies {
		cookies
			.jar
			.set_cookies(&mut response.headers().get_all(reqwest::header::SET_COOKIE).iter(), &pending.url);
		keep_session(state, &cookies, pending, sent.as_ref().and_then(session_value), &response);
	}
	Ok(response)
}

fn session_value(cookies: &reqwest::header::HeaderValue) -> Option<&str> {
	cookies
		.to_str()
		.ok()?
		.split("; ")
		.find_map(|cookie| cookie.strip_prefix(SESSION_COOKIE)?.strip_prefix('='))
}

/// Saves the session a response begins, and forgets the saved one when the server ends or no longer knows it.
fn keep_session(state: &TransportState, cookies: &CookieState, pending: &PendingRequest, sent: Option<&str>, response: &reqwest::Response) {
	let now = SystemTime::now();
	let begun = response.cookies().filter(|cookie| cookie.name() == SESSION_COOKIE).last().map(|cookie| {
		let expires = cookie.max_age().and_then(|age| now.checked_add(age)).or_else(|| cookie.expires());
		(cookie.value().to_owned(), expires.filter(|expires| *expires > now))
	});
	let current = cookies.jar.cookies(&pending.url);
	let current = current.as_ref().and_then(session_value);
	if let Some((value, Some(expires))) = &begun
		&& current == Some(value)
	{
		let session = SavedSession {
			origin: cookies.origin.clone(),
			value: value.clone(),
			expires: unix_seconds(*expires),
		};
		state.keeper.save(session, pending.epoch);
		return;
	}
	let unknown = response.status() == reqwest::StatusCode::UNAUTHORIZED && pending.url.path() == ACCOUNT_PATH;
	if let Some(sent) = sent
		&& (begun.is_some() || unknown)
	{
		state.keeper.forget(fingerprint(&cookies.origin, sent));
	}
}

fn activate(state: &Arc<TransportState>, handle: u32, pending: &PendingRequest, response: reqwest::Response) -> Result<String> {
	let status = response.status();
	let meta = serde_json::to_string(&MetaResponse {
		status: status.as_u16(),
		status_text: status.canonical_reason().unwrap_or_default().to_owned(),
		headers: response_headers(response.headers()),
	})
	.map_err(|_| TransportError::Serialize)?;
	let (sender, commands) = mpsc::channel(COMMAND_CHANNEL_CAPACITY);
	let active = ActiveRequest {
		commands: sender,
		cancel: pending.cancel.clone(),
	};
	state.change_requests(|requests| match requests.get(&handle) {
		Some(RequestState::Sending(sending)) if sending.epoch == pending.epoch => {
			requests.insert(handle, RequestState::Active(active.clone()));
			Ok(())
		}
		_ => Err(TransportError::SessionCleared),
	})?;
	let body = ResponseBody {
		finished: status_has_null_body(status.as_u16(), &pending.method),
		response,
		buffer: Bytes::new(),
		epoch: pending.epoch,
		cancel: active.cancel,
	};
	tokio::spawn(serve_reads(state.clone(), handle, body, commands));
	Ok(meta)
}

async fn do_read(state: &TransportState, handle: u32, max_bytes: u32) -> Result<String> {
	let commands = match state.requests.load().get(&handle) {
		Some(RequestState::Active(active)) => active.commands.clone(),
		Some(RequestState::Pending(_)) => return Err(TransportError::NotSent),
		Some(RequestState::Sending(_)) => return Err(TransportError::StillSending),
		None => return Err(TransportError::UnknownHandle),
	};
	let (reply, answer) = oneshot::channel();
	commands.send(ReadCommand { max_bytes, reply }).await.map_err(|_| TransportError::Closed)?;
	let result = answer.await.map_err(|_| TransportError::Closed)??;
	serde_json::to_string(&result).map_err(|_| TransportError::Serialize)
}

fn do_cancel(state: &TransportState, handle: u32) {
	if let Some(request) = state.remove_request(handle) {
		request.cancel();
	}
}

fn do_clear(state: &TransportState) -> u64 {
	let epoch = state.epoch.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
	state.cookies.store(None);
	state.keeper.end();
	for request in state.requests.swap(Arc::default()).values() {
		request.cancel();
	}
	epoch
}

/// The requests of the interface: to its own server with the session's cookies, and to local addresses and the theme site without.
#[module]
pub struct Transport;

#[module]
impl Transport {
	/// Prepares a request (JSON) and returns its handle and the session's epoch.
	///
	/// # Errors
	///
	/// Fails without a connected server, for an invalid request, or for an address the interface may not reach.
	pub fn start(request_json: String) -> std::result::Result<String, String> {
		STATE.keeper.set_data_dir(nsh_core::data_dir());
		do_start(&STATE, super::updates::active_origin(), &request_json).map_err(|error| error.to_string())
	}

	/// Sends a prepared request and returns the status and headers of its response.
	///
	/// # Errors
	///
	/// Fails when the request does not get an answer, is redirected or cancelled, or when the session ends.
	pub async fn meta(handle: u32) -> std::result::Result<String, String> {
		do_meta(&STATE, handle).await.map_err(|error| error.to_string())
	}

	/// The next part of the response's body as base64, at most `max_bytes` of it.
	///
	/// # Errors
	///
	/// Fails when the connection breaks, the request is cancelled or the session ends.
	pub async fn read(handle: u32, max_bytes: u32) -> std::result::Result<String, String> {
		do_read(&STATE, handle, max_bytes).await.map_err(|error| error.to_string())
	}

	/// Stops a request.
	pub fn cancel(handle: u32) {
		do_cancel(&STATE, handle);
	}

	/// Ends the session: forgets its cookies and the saved sign-in, stops its requests and returns the new epoch.
	pub fn clear() -> u64 {
		STATE.keeper.set_data_dir(nsh_core::data_dir());
		do_clear(&STATE)
	}

	/// The number of sessions that ended so far.
	pub fn epoch() -> u64 {
		STATE.epoch()
	}
}

static STATE: LazyLock<Arc<TransportState>> = LazyLock::new(|| Arc::new(TransportState::new(|epoch| SessionKeeper::new(epoch, system_entry))));

#[cfg(test)]
mod tests {
	use super::*;
	use std::io::{Read as _, Write as _};
	use std::net::TcpListener;
	use std::thread;

	fn test_state() -> Arc<TransportState> {
		Arc::new(TransportState::new(|epoch| SessionKeeper::new(epoch, || Err(keyring_core::Error::NoDefaultStore))))
	}

	fn start_request(state: &Arc<TransportState>, origin: &str, url: &str) -> u32 {
		let json = serde_json::json!({
			"url": url,
			"method": "GET",
			"headers": [],
			"credentials": "include",
		});
		let raw = do_start(state, Some(origin.to_owned()), &json.to_string()).unwrap();
		let parsed: StartResponse = serde_json::from_str(&raw).unwrap();
		parsed.handle
	}

	fn gated_server(status: &str, headers: &str, body: Vec<u8>) -> (String, oneshot::Receiver<()>, mpsc::Sender<()>, thread::JoinHandle<()>) {
		let listener = TcpListener::bind("127.0.0.1:0").unwrap();
		let address = listener.local_addr().unwrap();
		let status = status.to_owned();
		let headers = headers.to_owned();
		let (accepted, ready) = oneshot::channel();
		let (gate_tx, mut gate_rx) = mpsc::channel(1);
		let handle = thread::spawn(move || {
			let (mut stream, _) = listener.accept().unwrap();
			let mut request = [0; 4096];
			let _ = stream.read(&mut request);
			let _ = accepted.send(());
			let _ = gate_rx.blocking_recv();
			let head = format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\n{headers}Connection: close\r\n\r\n", body.len());
			let _ = stream.write_all(head.as_bytes());
			let _ = stream.write_all(&body);
		});
		(format!("http://{address}"), ready, gate_tx, handle)
	}

	fn join_server(handle: thread::JoinHandle<()>) {
		handle.join().unwrap();
	}

	#[test]
	fn eligible_external_accepts_local_mcp_and_theme_hosts() {
		let cases = [
			("http://localhost:3000/mcp", true),
			("http://127.0.0.1:8080/mcp", true),
			("https://myhost.local/mcp", true),
			("http://sub.localhost:3000/mcp", true),
			("https://tweakcn.com/r/themes/mono.json", true),
			("https://cdn.tweakcn.com/theme.json", false),
			("http://tweakcn.com/r/themes/mono.json", false),
			("https://chat.example.com/mcp", false),
			("ftp://localhost/mcp", false),
			("http://user:pass@localhost/mcp", false),
			("https://evil.com/mcp", false),
		];
		for (raw, expected) in cases {
			let url = url::Url::parse(raw).unwrap();
			assert_eq!(is_eligible_external_url(&url), expected, "URL: {raw}");
		}
	}

	#[test]
	fn redirect_status_only_rejects_real_redirects() {
		assert!(is_redirect_status(reqwest::StatusCode::MOVED_PERMANENTLY));
		assert!(is_redirect_status(reqwest::StatusCode::FOUND));
		assert!(is_redirect_status(reqwest::StatusCode::SEE_OTHER));
		assert!(is_redirect_status(reqwest::StatusCode::TEMPORARY_REDIRECT));
		assert!(is_redirect_status(reqwest::StatusCode::PERMANENT_REDIRECT));
		assert!(!is_redirect_status(reqwest::StatusCode::NOT_MODIFIED));
		assert!(!is_redirect_status(reqwest::StatusCode::OK));
		assert!(!is_redirect_status(reqwest::StatusCode::NO_CONTENT));
	}

	#[test]
	fn null_body_statuses_and_head() {
		assert!(status_has_null_body(204, &reqwest::Method::GET));
		assert!(status_has_null_body(205, &reqwest::Method::GET));
		assert!(status_has_null_body(304, &reqwest::Method::GET));
		assert!(status_has_null_body(200, &reqwest::Method::HEAD));
		assert!(!status_has_null_body(200, &reqwest::Method::GET));
		assert!(!status_has_null_body(201, &reqwest::Method::POST));
	}

	#[test]
	fn request_headers_strip_what_a_page_may_not_set() {
		let mut headers = vec![
			("Cookie".to_owned(), "session=secret".to_owned()),
			("Host".to_owned(), "evil.com".to_owned()),
			("Content-Length".to_owned(), "999".to_owned()),
			("Origin".to_owned(), "http://localhost".to_owned()),
			("REFERER".to_owned(), "http://localhost/".to_owned()),
			("Sec-Fetch-Site".to_owned(), "same-origin".to_owned()),
			("Proxy-Authorization".to_owned(), "Basic x".to_owned()),
			("Authorization".to_owned(), "Bearer token".to_owned()),
			("Content-Type".to_owned(), "application/json".to_owned()),
		];
		sanitize_request_headers(&mut headers);
		assert_eq!(headers.len(), 2);
		assert!(headers.iter().any(|(n, _)| n == "Authorization"));
		assert!(headers.iter().any(|(n, _)| n == "Content-Type"));
		assert!(!headers.iter().any(|(n, _)| n.to_lowercase() == "cookie"));
	}

	#[test]
	fn response_headers_strip_set_cookie() {
		let mut headers = reqwest::header::HeaderMap::new();
		headers.append(reqwest::header::SET_COOKIE, "session=abc; Secure".parse().unwrap());
		headers.append(reqwest::header::SET_COOKIE, "other=xyz".parse().unwrap());
		headers.append(reqwest::header::CONTENT_TYPE, "application/json".parse().unwrap());
		assert_eq!(response_headers(&headers), [("content-type".to_owned(), "application/json".to_owned())]);
	}

	#[test]
	fn start_rejects_missing_origin() {
		let state = test_state();
		let json = serde_json::json!({"url": "http://127.0.0.1:1/x", "method": "GET"});
		let result = do_start(&state, None, &json.to_string());
		assert_eq!(result.unwrap_err().to_string(), "transport: no active origin");
	}

	#[test]
	fn start_rejects_url_credentials() {
		let state = test_state();
		let json = serde_json::json!({
			"url": "http://user:pass@127.0.0.1:1/x",
			"method": "GET",
		});
		let result = do_start(&state, Some("http://127.0.0.1:1".to_owned()), &json.to_string());
		assert_eq!(result.unwrap_err().to_string(), "transport: URL credentials not allowed");
	}

	#[test]
	fn start_rejects_foreign_origin() {
		let state = test_state();
		let json = serde_json::json!({
			"url": "https://evil.example.com/x",
			"method": "GET",
		});
		let result = do_start(&state, Some("https://chat.example.com".to_owned()), &json.to_string());
		assert_eq!(result.unwrap_err().to_string(), "transport: origin not allowed");
	}

	#[test]
	fn jar_is_replaced_on_origin_change() {
		let state = test_state();
		let jar1 = state.cookies_for("https://one.example");
		let jar2 = state.cookies_for("https://one.example");
		assert!(Arc::ptr_eq(&jar1, &jar2));
		let jar3 = state.cookies_for("https://two.example");
		assert!(!Arc::ptr_eq(&jar1, &jar3));
	}

	#[test]
	fn clear_ends_the_session() {
		let state = test_state();
		let jar = state.cookies_for("https://one.example");
		let handle = start_request(&state, "https://one.example", "https://one.example/x");
		assert_eq!(do_clear(&state), 1);
		assert_eq!(state.epoch(), 1);
		assert!(state.cookies.load().is_none());
		assert!(state.remove_request(handle).is_none());
		assert!(!Arc::ptr_eq(&jar, &state.cookies_for("https://one.example")));
	}

	#[test]
	fn requests_started_at_the_same_time_all_stay() {
		let state = test_state();
		let threads: Vec<_> = (0..8)
			.map(|_| {
				let state = state.clone();
				thread::spawn(move || {
					(0..50)
						.map(|_| start_request(&state, "https://one.example", "https://one.example/x"))
						.collect::<Vec<_>>()
				})
			})
			.collect();
		let handles: Vec<u32> = threads.into_iter().flat_map(|thread| thread.join().unwrap()).collect();
		assert_eq!(state.requests.load().len(), 400);
		assert!(handles.iter().all(|handle| state.remove_request(*handle).is_some()));
		assert!(state.requests.load().is_empty());
	}

	#[tokio::test]
	async fn pre_header_cancel_rejects_meta() {
		let state = test_state();

		let (server, ready, gate, server_handle) = gated_server("200 OK", "", b"ok".to_vec());
		let url = format!("{server}/x");

		let handle = start_request(&state, &server, &url);

		let meta_state = state.clone();
		let meta_task = tokio::spawn(async move { do_meta(&meta_state, handle).await });

		tokio::time::timeout(Duration::from_secs(5), ready).await.unwrap().unwrap();
		do_cancel(&state, handle);
		let _ = gate.send(()).await;

		let result = tokio::time::timeout(Duration::from_secs(5), meta_task).await.expect("meta should not hang").unwrap();
		assert!(result.is_err());
		let err = result.unwrap_err().to_string();
		assert!(err.contains("cancelled") || err.contains("session cleared"), "unexpected error: {err}");
		join_server(server_handle);
	}

	#[tokio::test]
	async fn pre_header_clear_rejects_meta() {
		let state = test_state();
		let (server, ready, gate, server_handle) = gated_server("200 OK", "", b"ok".to_vec());
		let url = format!("{server}/x");
		let handle = start_request(&state, &server, &url);

		let meta_state = state.clone();
		let meta_task = tokio::spawn(async move { do_meta(&meta_state, handle).await });

		tokio::time::timeout(Duration::from_secs(5), ready).await.unwrap().unwrap();
		do_clear(&state);
		let _ = gate.send(()).await;

		let result = tokio::time::timeout(Duration::from_secs(5), meta_task).await.expect("meta should not hang").unwrap();
		assert!(result.is_err());
		assert!(result.unwrap_err().to_string().contains("session cleared"));
		join_server(server_handle);
	}

	#[tokio::test]
	async fn duplicate_meta_and_read_rejected_while_sending() {
		let state = test_state();
		let (server, ready, gate, server_handle) = gated_server("200 OK", "", b"ok".to_vec());
		let url = format!("{server}/x");
		let handle = start_request(&state, &server, &url);

		let meta_state = state.clone();
		let meta_task = tokio::spawn(async move { do_meta(&meta_state, handle).await });

		tokio::time::timeout(Duration::from_secs(5), ready).await.unwrap().unwrap();

		let dup = do_meta(&state, handle).await;
		assert!(dup.is_err());
		assert!(dup.unwrap_err().to_string().contains("already sending"));

		let read = do_read(&state, handle, 1024).await;
		assert!(read.is_err());
		assert!(read.unwrap_err().to_string().contains("still sending"));

		do_cancel(&state, handle);
		let _ = gate.send(()).await;
		let _ = tokio::time::timeout(Duration::from_secs(5), meta_task).await;
		join_server(server_handle);
	}

	#[tokio::test]
	async fn full_streamed_body_is_released() {
		let state = test_state();
		let body = b"hello world".to_vec();
		let (server, _ready, gate, server_handle) = gated_server("200 OK", "", body.clone());
		let url = format!("{server}/x");
		let handle = start_request(&state, &server, &url);

		let _ = gate.send(()).await;
		let meta = tokio::time::timeout(Duration::from_secs(5), do_meta(&state, handle))
			.await
			.expect("meta should not hang")
			.unwrap();
		let meta: MetaResponse = serde_json::from_str(&meta).unwrap();
		assert_eq!(meta.status, 200);

		let mut received = Vec::new();
		loop {
			let raw = tokio::time::timeout(Duration::from_secs(5), do_read(&state, handle, 4))
				.await
				.expect("read should not hang")
				.unwrap();
			let chunk: ReadResponse = serde_json::from_str(&raw).unwrap();
			if chunk.done {
				break;
			}
			if let Some(data) = chunk.data {
				received.extend_from_slice(&BASE64.decode(&data).unwrap());
			}
		}
		assert_eq!(received, body);

		let gone = do_read(&state, handle, 1024).await;
		assert!(gone.is_err());
		join_server(server_handle);
	}

	#[tokio::test]
	async fn compressed_bodies_arrive_decompressed() {
		let state = test_state();
		let body = vec![
			31, 139, 8, 0, 0, 0, 0, 0, 0, 255, 203, 72, 205, 201, 201, 87, 72, 206, 207, 45, 40, 74, 45, 46, 78, 77, 81, 40, 207, 47, 202, 73, 1, 0, 161, 45, 148, 83,
			22, 0, 0, 0,
		];
		let (server, _ready, gate, server_handle) = gated_server("200 OK", "Content-Encoding: gzip\r\n", body);
		let handle = start_request(&state, &server, &format!("{server}/x"));
		let _ = gate.send(()).await;
		do_meta(&state, handle).await.unwrap();
		let mut received = Vec::new();
		loop {
			let chunk: ReadResponse = serde_json::from_str(&do_read(&state, handle, 1024).await.unwrap()).unwrap();
			if chunk.done {
				break;
			}
			received.extend(BASE64.decode(chunk.data.unwrap()).unwrap());
		}
		assert_eq!(received, b"hello compressed world");
		join_server(server_handle);
	}

	#[tokio::test]
	async fn no_content_204_has_null_body() {
		let state = test_state();
		let (server, _ready, gate, server_handle) = gated_server("204 No Content", "", Vec::new());
		let url = format!("{server}/x");
		let handle = start_request(&state, &server, &url);

		let _ = gate.send(()).await;
		let meta = tokio::time::timeout(Duration::from_secs(5), do_meta(&state, handle))
			.await
			.expect("meta should not hang")
			.unwrap();
		let meta: MetaResponse = serde_json::from_str(&meta).unwrap();
		assert_eq!(meta.status, 204);

		let raw = tokio::time::timeout(Duration::from_secs(5), do_read(&state, handle, 1024))
			.await
			.expect("read should not hang")
			.unwrap();
		let chunk: ReadResponse = serde_json::from_str(&raw).unwrap();
		assert!(chunk.done);
		assert!(chunk.data.is_none());
		join_server(server_handle);
	}

	#[tokio::test]
	async fn not_modified_304_is_retained_not_rejected() {
		let state = test_state();
		let (server, _ready, gate, server_handle) = gated_server("304 Not Modified", "", Vec::new());
		let url = format!("{server}/x");
		let handle = start_request(&state, &server, &url);

		let _ = gate.send(()).await;
		let meta = tokio::time::timeout(Duration::from_secs(5), do_meta(&state, handle))
			.await
			.expect("meta should not hang")
			.unwrap();
		let meta: MetaResponse = serde_json::from_str(&meta).unwrap();
		assert_eq!(meta.status, 304);

		let raw = tokio::time::timeout(Duration::from_secs(5), do_read(&state, handle, 1024))
			.await
			.expect("read should not hang")
			.unwrap();
		let chunk: ReadResponse = serde_json::from_str(&raw).unwrap();
		assert!(chunk.done);
		join_server(server_handle);
	}

	#[tokio::test]
	async fn real_redirect_is_rejected() {
		let state = test_state();
		let (server, _ready, gate, server_handle) = gated_server("302 Found", "Location: http://other.example.com/\r\n", Vec::new());
		let url = format!("{server}/x");
		let handle = start_request(&state, &server, &url);

		let _ = gate.send(()).await;
		let result = tokio::time::timeout(Duration::from_secs(5), do_meta(&state, handle))
			.await
			.expect("meta should not hang");
		assert!(result.is_err());
		assert!(result.unwrap_err().to_string().contains("redirect refused"));
		join_server(server_handle);
	}

	#[tokio::test]
	async fn cookies_are_private_and_stored_before_meta_returns() {
		let state = test_state();
		let (server, _ready, gate, server_handle) = gated_server("200 OK", "Set-Cookie: session=secret123; Path=/\r\n", b"ok".to_vec());
		let url = format!("{server}/x");
		let handle = start_request(&state, &server, &url);

		let _ = gate.send(()).await;
		let meta = tokio::time::timeout(Duration::from_secs(5), do_meta(&state, handle))
			.await
			.expect("meta should not hang")
			.unwrap();
		let meta: MetaResponse = serde_json::from_str(&meta).unwrap();

		assert!(!meta.headers.iter().any(|(n, _)| n.to_lowercase() == "set-cookie"), "Set-Cookie leaked to TS");

		let jar = &state.cookies_for(&server).jar;
		let parsed_url = url::Url::parse(&url).unwrap();
		let cookie_header = jar.cookies(&parsed_url);
		assert!(cookie_header.is_some(), "cookie not stored before meta returned");
		assert!(cookie_header.unwrap().to_str().unwrap().contains("session=secret123"));

		do_cancel(&state, handle);
		join_server(server_handle);
	}

	#[tokio::test]
	async fn clear_during_body_stream_prevents_delivery() {
		let state = test_state();
		let (server, _ready, gate, server_handle) = gated_server("200 OK", "", b"data".to_vec());
		let url = format!("{server}/x");
		let handle = start_request(&state, &server, &url);

		let _ = gate.send(()).await;
		let meta = tokio::time::timeout(Duration::from_secs(5), do_meta(&state, handle))
			.await
			.expect("meta should not hang")
			.unwrap();
		let _: MetaResponse = serde_json::from_str(&meta).unwrap();

		do_clear(&state);

		let raw = tokio::time::timeout(Duration::from_secs(5), do_read(&state, handle, 1024))
			.await
			.expect("read should not hang")
			.unwrap_err()
			.to_string();
		assert!(raw.contains("session cleared") || raw.contains("unknown handle"));
		join_server(server_handle);
	}

	const LOGIN: &str = "Set-Cookie: oxidechat_session=secret123; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800\r\n";

	fn app(store: &Arc<keyring_core::CredentialStore>, data_dir: &std::path::Path) -> Arc<TransportState> {
		let store = store.clone();
		let state = TransportState::new(|epoch| SessionKeeper::new(epoch, move || store.build("service", "user", None)));
		state.keeper.set_data_dir(Some(data_dir.to_owned()));
		Arc::new(state)
	}

	/// Answers one request after the other with the given status and headers, and returns what was asked.
	fn scripted_server(answers: &[(&str, &str)]) -> (String, thread::JoinHandle<Vec<String>>) {
		let listener = TcpListener::bind("127.0.0.1:0").unwrap();
		let address = listener.local_addr().unwrap();
		let answers: Vec<String> = answers
			.iter()
			.map(|(status, headers)| format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\n{headers}Connection: close\r\n\r\n"))
			.collect();
		let handle = thread::spawn(move || {
			answers
				.iter()
				.map(|answer| {
					let (mut stream, _) = listener.accept().unwrap();
					let mut request = [0; 4096];
					let length = stream.read(&mut request).unwrap();
					stream.write_all(answer.as_bytes()).unwrap();
					String::from_utf8_lossy(&request[..length]).to_lowercase()
				})
				.collect()
		});
		(format!("http://{address}"), handle)
	}

	async fn ask(state: &Arc<TransportState>, server: &str, path: &str) {
		let handle = start_request(state, server, &format!("{server}{path}"));
		tokio::time::timeout(Duration::from_secs(5), do_meta(state, handle)).await.unwrap().unwrap();
	}

	#[tokio::test]
	async fn a_sign_in_is_back_after_a_restart_until_logout() {
		let store: Arc<keyring_core::CredentialStore> = keyring_core::mock::Store::new().unwrap();
		let directory = tempfile::tempdir().unwrap();
		let (server, requests) = scripted_server(&[("200 OK", LOGIN), ("200 OK", ""), ("200 OK", "")]);

		let first = app(&store, directory.path());
		ask(&first, &server, "/api/v1/auth/login").await;
		assert!(first.keeper.restore(&server).await.is_some());

		let second = app(&store, directory.path());
		ask(&second, &server, ACCOUNT_PATH).await;
		do_clear(&second);

		ask(&app(&store, directory.path()), &server, ACCOUNT_PATH).await;
		let requests = requests.join().unwrap();
		assert!(!requests[0].contains("cookie:"));
		assert!(requests[1].contains("cookie: oxidechat_session=secret123"), "{}", requests[1]);
		assert!(!requests[2].contains("cookie:"), "{}", requests[2]);
	}

	#[tokio::test]
	async fn the_server_can_end_a_saved_sign_in() {
		let logout = "Set-Cookie: oxidechat_session=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT\r\n";
		for (path, status, headers, stays) in [
			("/api/v1/auth/logout", "200 OK", logout, false),
			(ACCOUNT_PATH, "401 Unauthorized", "", false),
			("/api/v1/chats", "401 Unauthorized", "", true),
			(ACCOUNT_PATH, "503 Service Unavailable", "", true),
		] {
			let store: Arc<keyring_core::CredentialStore> = keyring_core::mock::Store::new().unwrap();
			let directory = tempfile::tempdir().unwrap();
			let (server, requests) = scripted_server(&[("200 OK", LOGIN), (status, headers)]);
			let state = app(&store, directory.path());
			ask(&state, &server, "/api/v1/auth/login").await;
			ask(&state, &server, path).await;
			assert_eq!(state.keeper.restore(&server).await.is_some(), stays, "{status} for {path}");
			requests.join().unwrap();
		}
	}

	#[tokio::test]
	async fn a_sign_in_without_an_expiry_ends_with_the_app() {
		let store: Arc<keyring_core::CredentialStore> = keyring_core::mock::Store::new().unwrap();
		let directory = tempfile::tempdir().unwrap();
		let (server, requests) = scripted_server(&[("200 OK", "Set-Cookie: oxidechat_session=secret123; Path=/\r\n")]);
		let state = app(&store, directory.path());
		ask(&state, &server, "/api/v1/auth/login").await;
		assert!(state.keeper.restore(&server).await.is_none());
		requests.join().unwrap();
	}
}
