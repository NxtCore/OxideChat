use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use nsh_core::element::module;
use reqwest::cookie::{CookieStore, Jar};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::sync::{Notify, mpsc, oneshot};

const MAX_READ_BYTES: u32 = 256 * 1024;
const COMMAND_CHANNEL_CAPACITY: usize = 4;
const IDLE_ACTOR_TIMEOUT: Duration = Duration::from_secs(300);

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
	method: String,
	headers: Vec<(String, String)>,
	body: Option<Vec<u8>>,
	credentialed: bool,
	origin: Option<String>,
	epoch: u64,
	cancel: Arc<Notify>,
}

struct SendingRequest {
	cancel: Arc<Notify>,
	epoch: u64,
}

struct ActiveRequest {
	command_tx: mpsc::Sender<RequestCommand>,
	cancel: Arc<Notify>,
}

enum RequestState {
	Pending(PendingRequest),
	Sending(SendingRequest),
	Active(ActiveRequest),
}

enum RequestCommand {
	Read {
		max_bytes: u32,
		reply: oneshot::Sender<Result<ReadResponse, String>>,
	},
	Cancel,
}

struct CookieState {
	origin: String,
	jar: Arc<Jar>,
}

struct TransportState {
	cookies: RwLock<Option<CookieState>>,
	requests: RwLock<HashMap<u32, RequestState>>,
	epoch: AtomicU64,
	next_handle: AtomicU32,
}

impl TransportState {
	fn new() -> Self {
		Self {
			cookies: RwLock::new(None),
			requests: RwLock::new(HashMap::new()),
			epoch: AtomicU64::new(0),
			next_handle: AtomicU32::new(1),
		}
	}

	fn alloc_handle(&self) -> u32 {
		self.next_handle.fetch_add(1, Ordering::SeqCst)
	}

	fn epoch(&self) -> u64 {
		self.epoch.load(Ordering::SeqCst)
	}

	fn jar_for(&self, origin: &str) -> Arc<Jar> {
		{
			let guard = self.cookies.read().unwrap_or_else(|e| e.into_inner());
			if let Some(state) = guard.as_ref() {
				if state.origin == origin {
					return state.jar.clone();
				}
			}
		}
		let mut guard = self.cookies.write().unwrap_or_else(|e| e.into_inner());
		if let Some(state) = guard.as_ref() {
			if state.origin == origin {
				return state.jar.clone();
			}
		}
		let jar = Arc::new(Jar::default());
		*guard = Some(CookieState {
			origin: origin.to_owned(),
			jar: jar.clone(),
		});
		jar
	}

	fn clear_cookies(&self) {
		let mut guard = self.cookies.write().unwrap_or_else(|e| e.into_inner());
		*guard = None;
	}
}

fn active_origin() -> Option<String> {
	super::updates::active_origin()
}

fn is_eligible_external_url(url: &url::Url) -> bool {
	if url.scheme() != "http" && url.scheme() != "https" {
		return false;
	}
	if !url.username().is_empty() || url.password().is_some() {
		return false;
	}
	let host = url.host_str().unwrap_or("").trim_end_matches('.').to_lowercase();
	host == "localhost" || host == "127.0.0.1" || host.ends_with(".localhost") || host.ends_with(".local") || host == "tweakcn.com" || host.ends_with(".tweakcn.com")
}

fn pooled_client() -> Result<&'static reqwest::Client, String> {
	static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
	if let Some(client) = CLIENT.get() {
		return Ok(client);
	}
	let client = reqwest::Client::builder()
		.redirect(reqwest::redirect::Policy::none())
		.build()
		.map_err(|_| "transport: client build failed".to_owned())?;
	Ok(CLIENT.get_or_init(|| client))
}

fn sanitize_request_headers(headers: &mut Vec<(String, String)>) {
	headers.retain(|(name, _)| {
		let lower = name.to_lowercase();
		lower != "cookie" && lower != "host" && lower != "content-length"
	});
}

fn sanitize_response_headers(headers: &mut Vec<(String, String)>) {
	headers.retain(|(name, _)| name.to_lowercase() != "set-cookie");
}

fn status_has_null_body(status: u16, method: &str) -> bool {
	matches!(status, 204 | 205 | 304) || method.eq_ignore_ascii_case("HEAD")
}

fn is_redirect_status(status: reqwest::StatusCode) -> bool {
	matches!(status.as_u16(), 301 | 302 | 303 | 307 | 308)
}

async fn request_actor(
	state: Arc<TransportState>,
	handle: u32,
	response: reqwest::Response,
	epoch: u64,
	cancel: Arc<Notify>,
	mut command_rx: mpsc::Receiver<RequestCommand>,
	null_body: bool,
) {
	use futures_util::StreamExt;

	let mut body = response.bytes_stream();
	let mut buffer: Vec<u8> = Vec::new();
	let mut finished = null_body;

	loop {
		let command = match tokio::time::timeout(IDLE_ACTOR_TIMEOUT, command_rx.recv()).await {
			Ok(Some(command)) => command,
			Ok(None) => break,
			Err(_) => break,
		};
		match command {
			RequestCommand::Cancel => break,
			RequestCommand::Read { max_bytes, reply } => {
				if state.epoch() != epoch {
					let _ = reply.send(Err("transport: session cleared".to_owned()));
					break;
				}
				let limit = (max_bytes.min(MAX_READ_BYTES)) as usize;

				if buffer.is_empty() && !finished {
					tokio::select! {
						chunk = body.next() => {
							if state.epoch() != epoch {
								let _ = reply.send(Err("transport: session cleared".to_owned()));
								break;
							}
							match chunk {
								Some(Ok(chunk)) => buffer.extend_from_slice(&chunk),
								Some(Err(_)) => {
									let _ = reply.send(Err("transport: body read failed".to_owned()));
									if let Ok(mut requests) = state.requests.write() {
										requests.remove(&handle);
									}
									return;
								}
								None => finished = true,
							}
						}
						_ = cancel.notified() => {
							let _ = reply.send(Err("transport: cancelled".to_owned()));
							if let Ok(mut requests) = state.requests.write() {
								requests.remove(&handle);
							}
							return;
						}
					}
				}

				if state.epoch() != epoch {
					let _ = reply.send(Err("transport: session cleared".to_owned()));
					break;
				}

				let take = buffer.len().min(limit);
				let data: Vec<u8> = buffer.drain(..take).collect();
				let done = data.is_empty() && finished;
				let encoded = if data.is_empty() { None } else { Some(BASE64.encode(&data)) };
				if reply.send(Ok(ReadResponse { done, data: encoded })).is_err() {
					break;
				}
				if done {
					break;
				}
			}
		}
	}

	if let Ok(mut requests) = state.requests.write() {
		requests.remove(&handle);
	}
}

fn do_start(state: &Arc<TransportState>, origin: Option<String>, request_json: String) -> Result<String, String> {
	let request: StartRequest = serde_json::from_str(&request_json).map_err(|_| "transport: invalid request".to_owned())?;

	let url = url::Url::parse(&request.url).map_err(|_| "transport: invalid URL".to_owned())?;
	if url.scheme() != "http" && url.scheme() != "https" {
		return Err("transport: unsupported scheme".to_owned());
	}
	if !url.username().is_empty() || url.password().is_some() {
		return Err("transport: URL credentials not allowed".to_owned());
	}

	if origin.is_none() {
		return Err("transport: no active origin".to_owned());
	}

	let request_origin = url.origin().ascii_serialization();
	let is_same_origin = origin.as_deref() == Some(request_origin.as_str());
	let omit = request.credentials.as_deref() == Some("omit");
	let credentialed = !omit && is_same_origin;

	if !is_same_origin && !is_eligible_external_url(&url) {
		return Err("transport: origin not allowed".to_owned());
	}

	let body = match &request.body {
		Some(b64) => Some(BASE64.decode(b64).map_err(|_| "transport: invalid body".to_owned())?),
		None => None,
	};

	let mut headers = request.headers;
	sanitize_request_headers(&mut headers);

	let handle = state.alloc_handle();
	let epoch = state.epoch();

	if credentialed {
		if let Some(ref o) = origin {
			state.jar_for(o);
		}
	}

	let pending = PendingRequest {
		url,
		method: request.method,
		headers,
		body,
		credentialed,
		origin,
		epoch,
		cancel: Arc::new(Notify::new()),
	};

	{
		let mut requests = state.requests.write().map_err(|_| "transport: state poisoned".to_owned())?;
		requests.insert(handle, RequestState::Pending(pending));
	}

	serde_json::to_string(&StartResponse { handle, epoch }).map_err(|_| "transport: serialize failed".to_owned())
}

async fn do_meta(state: &Arc<TransportState>, handle: u32) -> Result<String, String> {
	let (pending, cancel) = {
		let mut requests = state.requests.write().map_err(|_| "transport: state poisoned".to_owned())?;
		match requests.get(&handle) {
			Some(RequestState::Pending(_)) => {
				let Some(RequestState::Pending(p)) = requests.remove(&handle) else {
					return Err("transport: unknown handle".to_owned());
				};
				let cancel = p.cancel.clone();
				requests.insert(
					handle,
					RequestState::Sending(SendingRequest {
						cancel: cancel.clone(),
						epoch: p.epoch,
					}),
				);
				(p, cancel)
			}
			Some(RequestState::Sending(_)) => return Err("transport: request already sending".to_owned()),
			Some(RequestState::Active(_)) => return Err("transport: request already sent".to_owned()),
			None => return Err("transport: unknown handle".to_owned()),
		}
	};

	let result = send_and_promote(state, handle, pending, cancel).await;
	if result.is_err() {
		remove_request(state, handle);
	}
	result
}

async fn send_and_promote(state: &Arc<TransportState>, handle: u32, pending: PendingRequest, cancel: Arc<Notify>) -> Result<String, String> {
	let PendingRequest {
		url,
		method,
		headers,
		body,
		credentialed,
		origin,
		epoch,
		cancel: _,
	} = pending;

	if state.epoch() != epoch {
		return Err("transport: session cleared".to_owned());
	}

	let client = pooled_client()?;
	let verb = reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| "transport: invalid method".to_owned())?;
	let mut builder = client.request(verb, url.clone());
	for (name, value) in &headers {
		builder = builder.header(name, value);
	}

	let jar = if credentialed {
		match &origin {
			Some(o) if url.origin().ascii_serialization() == *o => {
				let jar = state.jar_for(o);
				if let Some(cookie_header) = jar.cookies(&url) {
					builder = builder.header(reqwest::header::COOKIE, cookie_header);
				}
				Some(jar)
			}
			_ => None,
		}
	} else {
		None
	};

	if let Some(body) = body {
		builder = builder.body(body);
	}

	let response = tokio::select! {
		result = builder.send() => {
			result.map_err(|_| "transport: request failed".to_owned())?
		}
		_ = cancel.notified() => {
			if state.epoch() != epoch {
				return Err("transport: session cleared".to_owned());
			}
			return Err("transport: cancelled".to_owned());
		}
	};

	if is_redirect_status(response.status()) {
		return Err("transport: redirect refused".to_owned());
	}

	if state.epoch() != epoch {
		return Err("transport: session cleared".to_owned());
	}

	if let Some(jar) = &jar {
		let mut set_cookie_headers = response.headers().get_all(reqwest::header::SET_COOKIE).iter();
		jar.set_cookies(&mut set_cookie_headers, &url);
	}

	let status = response.status();
	let null_body = status_has_null_body(status.as_u16(), &method);
	let mut headers: Vec<(String, String)> = response
		.headers()
		.iter()
		.filter_map(|(name, value)| value.to_str().ok().map(|v| (name.as_str().to_owned(), v.to_owned())))
		.collect();
	sanitize_response_headers(&mut headers);

	let (command_tx, command_rx) = mpsc::channel(COMMAND_CHANNEL_CAPACITY);
	{
		let mut requests = state.requests.write().map_err(|_| "transport: state poisoned".to_owned())?;
		match requests.get(&handle) {
			Some(RequestState::Sending(sending)) if sending.epoch == epoch => {
				requests.insert(
					handle,
					RequestState::Active(ActiveRequest {
						command_tx,
						cancel: cancel.clone(),
					}),
				);
			}
			_ => {
				return Err("transport: session cleared".to_owned());
			}
		}
	}

	tokio::spawn(request_actor(state.clone(), handle, response, epoch, cancel, command_rx, null_body));

	serde_json::to_string(&MetaResponse {
		status: status.as_u16(),
		status_text: status.canonical_reason().unwrap_or("").to_owned(),
		headers,
	})
	.map_err(|_| "transport: serialize failed".to_owned())
}

async fn do_read(state: &Arc<TransportState>, handle: u32, max_bytes: u32) -> Result<String, String> {
	let command_tx = {
		let requests = state.requests.read().map_err(|_| "transport: state poisoned".to_owned())?;
		match requests.get(&handle) {
			Some(RequestState::Active(active)) => active.command_tx.clone(),
			Some(RequestState::Pending(_)) => return Err("transport: call meta first".to_owned()),
			Some(RequestState::Sending(_)) => return Err("transport: request still sending".to_owned()),
			None => return Err("transport: unknown handle".to_owned()),
		}
	};

	let (reply_tx, reply_rx) = oneshot::channel();
	command_tx
		.send(RequestCommand::Read { max_bytes, reply: reply_tx })
		.await
		.map_err(|_| "transport: request closed".to_owned())?;

	let result = reply_rx.await.map_err(|_| "transport: request closed".to_owned())??;

	if result.done {
		remove_request(state, handle);
	}

	serde_json::to_string(&result).map_err(|_| "transport: serialize failed".to_owned())
}

fn do_cancel(state: &Arc<TransportState>, handle: u32) -> Result<(), String> {
	let (command_tx, cancel) = {
		let requests = state.requests.read().map_err(|_| "transport: state poisoned".to_owned())?;
		match requests.get(&handle) {
			Some(RequestState::Active(active)) => (Some(active.command_tx.clone()), Some(active.cancel.clone())),
			Some(RequestState::Sending(sending)) => (None, Some(sending.cancel.clone())),
			Some(RequestState::Pending(p)) => (None, Some(p.cancel.clone())),
			None => (None, None),
		}
	};
	if let Some(tx) = command_tx {
		let _ = tx.try_send(RequestCommand::Cancel);
	}
	if let Some(notify) = cancel {
		notify.notify_one();
	}
	remove_request(state, handle);
	Ok(())
}

fn do_clear(state: &Arc<TransportState>) -> u64 {
	state.epoch.fetch_add(1, Ordering::SeqCst);
	state.clear_cookies();
	if let Ok(requests) = state.requests.read() {
		for (_, request) in requests.iter() {
			match request {
				RequestState::Active(active) => {
					let _ = active.command_tx.try_send(RequestCommand::Cancel);
					active.cancel.notify_one();
				}
				RequestState::Sending(sending) => sending.cancel.notify_one(),
				RequestState::Pending(p) => p.cancel.notify_one(),
			}
		}
	}
	if let Ok(mut requests) = state.requests.write() {
		requests.clear();
	}
	state.epoch()
}

#[module]
pub struct Transport;

#[module]
impl Transport {
	pub fn start(request_json: String) -> Result<String, String> {
		do_start(&state(), active_origin(), request_json)
	}

	pub async fn meta(handle: u32) -> Result<String, String> {
		do_meta(&state(), handle).await
	}

	pub async fn read(handle: u32, max_bytes: u32) -> Result<String, String> {
		do_read(&state(), handle, max_bytes).await
	}

	pub fn cancel(handle: u32) -> Result<(), String> {
		do_cancel(&state(), handle)
	}

	pub fn clear() -> u64 {
		do_clear(&state())
	}

	pub fn epoch() -> u64 {
		state().epoch()
	}
}

static STATE: std::sync::OnceLock<Arc<TransportState>> = std::sync::OnceLock::new();

fn state() -> Arc<TransportState> {
	STATE.get_or_init(|| Arc::new(TransportState::new())).clone()
}

fn remove_request(state: &TransportState, handle: u32) {
	if let Ok(mut requests) = state.requests.write() {
		requests.remove(&handle);
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use std::io::{Read as _, Write as _};
	use std::net::TcpListener;
	use std::thread;

	fn test_state() -> Arc<TransportState> {
		Arc::new(TransportState::new())
	}

	fn start_request(state: &Arc<TransportState>, origin: &str, url: &str) -> u32 {
		let json = serde_json::json!({
			"url": url,
			"method": "GET",
			"headers": [],
			"credentials": "include",
		});
		let raw = do_start(state, Some(origin.to_owned()), json.to_string()).unwrap();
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
			("https://cdn.tweakcn.com/theme.json", true),
			("https://chat.example.com/mcp", false),
			("ftp://localhost/mcp", false),
			("http://user:pass@localhost/mcp", false),
			("https://evil.com/mcp", false),
		];
		for (raw, expected) in cases {
			let url = url::Url::parse(raw).unwrap();
			assert_eq!(is_eligible_external_url(&url), expected, "URL: {}", raw);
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
		assert!(status_has_null_body(204, "GET"));
		assert!(status_has_null_body(205, "GET"));
		assert!(status_has_null_body(304, "GET"));
		assert!(status_has_null_body(200, "HEAD"));
		assert!(status_has_null_body(200, "head"));
		assert!(!status_has_null_body(200, "GET"));
		assert!(!status_has_null_body(201, "POST"));
	}

	#[test]
	fn request_headers_strip_cookie_host_and_content_length() {
		let mut headers = vec![
			("Cookie".to_owned(), "session=secret".to_owned()),
			("Host".to_owned(), "evil.com".to_owned()),
			("Content-Length".to_owned(), "999".to_owned()),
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
		let mut headers = vec![
			("Set-Cookie".to_owned(), "session=abc; Secure".to_owned()),
			("Content-Type".to_owned(), "application/json".to_owned()),
			("set-cookie".to_owned(), "other=xyz".to_owned()),
		];
		sanitize_response_headers(&mut headers);
		assert_eq!(headers.len(), 1);
		assert_eq!(headers[0].0, "Content-Type");
	}

	#[test]
	fn start_rejects_missing_origin() {
		let state = test_state();
		let json = serde_json::json!({"url": "http://127.0.0.1:1/x", "method": "GET"});
		let result = do_start(&state, None, json.to_string());
		assert_eq!(result.unwrap_err(), "transport: no active origin");
	}

	#[test]
	fn start_rejects_url_credentials() {
		let state = test_state();
		let json = serde_json::json!({
			"url": "http://user:pass@127.0.0.1:1/x",
			"method": "GET",
		});
		let result = do_start(&state, Some("http://127.0.0.1:1".to_owned()), json.to_string());
		assert_eq!(result.unwrap_err(), "transport: URL credentials not allowed");
	}

	#[test]
	fn start_rejects_foreign_origin() {
		let state = test_state();
		let json = serde_json::json!({
			"url": "https://evil.example.com/x",
			"method": "GET",
		});
		let result = do_start(&state, Some("https://chat.example.com".to_owned()), json.to_string());
		assert_eq!(result.unwrap_err(), "transport: origin not allowed");
	}

	#[test]
	fn jar_is_replaced_on_origin_change() {
		let state = test_state();
		let jar1 = state.jar_for("https://one.example");
		let jar2 = state.jar_for("https://one.example");
		assert!(Arc::ptr_eq(&jar1, &jar2));
		let jar3 = state.jar_for("https://two.example");
		assert!(!Arc::ptr_eq(&jar1, &jar3));
	}

	#[test]
	fn clear_cookies_removes_jar() {
		let state = test_state();
		state.jar_for("https://one.example");
		assert!(state.cookies.read().unwrap().is_some());
		state.clear_cookies();
		assert!(state.cookies.read().unwrap().is_none());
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
		do_cancel(&state, handle).unwrap();
		let _ = gate.send(()).await;

		let result = tokio::time::timeout(Duration::from_secs(5), meta_task).await.expect("meta should not hang").unwrap();
		assert!(result.is_err());
		let err = result.unwrap_err();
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
		assert!(result.unwrap_err().contains("session cleared"));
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
		assert!(dup.unwrap_err().contains("already sending"));

		let read = do_read(&state, handle, 1024).await;
		assert!(read.is_err());
		assert!(read.unwrap_err().contains("still sending"));

		do_cancel(&state, handle).unwrap();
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
		assert!(result.unwrap_err().contains("redirect refused"));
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

		let jar = state.jar_for(&server);
		let parsed_url = url::Url::parse(&url).unwrap();
		let cookie_header = jar.cookies(&parsed_url);
		assert!(cookie_header.is_some(), "cookie not stored before meta returned");
		assert!(cookie_header.unwrap().to_str().unwrap().contains("session=secret123"));

		do_cancel(&state, handle).unwrap();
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
			.unwrap_err();
		assert!(raw.contains("session cleared") || raw.contains("unknown handle"));
		join_server(server_handle);
	}
}
