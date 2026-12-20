use async_trait::async_trait;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::Duration;

use super::super::executor::{ToolContext, ToolError, ToolExecutor};

const EXA_GLOBAL_URL: &str = "https://api.exa.ai";
const EXA_EU_URL: &str = "https://api.eu.exa.ai";
const TAVILY_API_URL: &str = "https://api.tavily.com/search";
const TAVILY_EXTRACT_URL: &str = "https://api.tavily.com/extract";

#[derive(Debug, Serialize, Deserialize)]
pub struct WebsearchInput {
	pub query: String,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub num_results: Option<u32>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CrawlInput {
	pub url: String,
}

#[derive(Debug, Serialize)]
pub struct WebsearchResult {
	pub title: Option<String>,
	pub url: String,
	pub description: Option<String>,
}

#[derive(Debug, Serialize)]
struct ExaSearchRequest {
	query: String,
	#[serde(skip_serializing_if = "Option::is_none")]
	num_results: Option<u32>,
	#[serde(skip_serializing_if = "Option::is_none")]
	use_autoprompt: Option<bool>,
	contents: ExaContentsConfig,
}

#[derive(Debug, Serialize)]
struct ExaContentsConfig {
	text: bool,
	highlights: bool,
}

#[derive(Debug, Deserialize)]
struct ExaSearchResponse {
	results: Vec<ExaResult>,
}

#[derive(Debug, Deserialize)]
struct ExaResult {
	title: Option<String>,
	url: String,
	text: Option<String>,
}

#[derive(Debug, Serialize)]
struct ExaContentsRequest {
	ids: Vec<String>,
	text: bool,
}

#[derive(Debug, Deserialize)]
struct ExaContentsResponse {
	results: Vec<ExaContentResult>,
}

#[derive(Debug, Deserialize)]
struct ExaContentResult {
	url: String,
	title: Option<String>,
	text: String,
}

#[derive(Debug, Serialize)]
struct TavilySearchRequest {
	#[serde(rename = "api_key")]
	api_key: String,
	query: String,
	#[serde(skip_serializing_if = "Option::is_none")]
	max_results: Option<u32>,
	include_answer: bool,
	include_raw_content: bool,
}

#[derive(Debug, Deserialize)]
struct TavilySearchResponse {
	results: Vec<TavilyResult>,
}

#[derive(Debug, Deserialize)]
struct TavilyResult {
	title: Option<String>,
	url: String,
	content: Option<String>,
}

#[derive(Debug, Serialize)]
struct TavilyExtractRequest {
	#[serde(rename = "api_key")]
	api_key: String,
	urls: Vec<String>,
	include_images: bool,
}

#[derive(Debug, Deserialize)]
struct TavilyExtractResponse {
	results: Vec<TavilyExtractResult>,
}

#[derive(Debug, Deserialize)]
struct TavilyExtractResult {
	url: String,
	raw_content: Option<String>,
}

/// Returns the Exa API base URL for the tool's `region` setting: `eu` is Exa's EU data residency endpoint, anything else the global one.
#[must_use]
pub fn exa_base_url(region: Option<&str>) -> &'static str {
	match region {
		Some("eu") => EXA_EU_URL,
		_ => EXA_GLOBAL_URL,
	}
}

pub struct WebsearchExecutor {
	client: Client,
}

impl WebsearchExecutor {
	pub fn new() -> Result<Self, ToolError> {
		let client = Client::builder()
			.timeout(Duration::from_secs(30))
			.build()
			.map_err(|e| ToolError::Internal(format!("Failed to create HTTP client: {e}")))?;

		Ok(Self { client })
	}

	async fn post_json<Req, Res>(&self, url: &str, bearer_key: Option<&str>, error_label: &str, body: &Req) -> Result<Res, ToolError>
	where
		Req: Serialize + Sync,
		Res: for<'de> Deserialize<'de>,
	{
		let mut request = self.client.post(url).header("Content-Type", "application/json");
		if let Some(api_key) = bearer_key {
			request = request.header("Authorization", format!("Bearer {api_key}"));
		}
		let response = request
			.json(body)
			.send()
			.await
			.map_err(|e| ToolError::HttpError(format!("{error_label} API request failed: {e}")))?;

		let status = response.status();
		if !status.is_success() {
			let error_body = response.text().await.unwrap_or_default();
			return Err(ToolError::HttpError(format!("{error_label} API error {status}: {error_body}")));
		}

		response
			.json()
			.await
			.map_err(|e| ToolError::ExecutionFailed(format!("Failed to parse {error_label} response: {e}")))
	}

	fn format_results(results: &[WebsearchResult], provider: &str, crawl: bool) -> Value {
		if crawl {
			json!({
				"results": results,
				"count": results.len(),
				"provider": provider,
				"mode": "crawl"
			})
		} else {
			json!({
				"results": results,
				"count": results.len(),
				"provider": provider
			})
		}
	}

	async fn execute_exa(&self, input: &WebsearchInput, api_key: &str, base_url: &str) -> Result<Value, ToolError> {
		let request_body = ExaSearchRequest {
			query: input.query.clone(),
			num_results: input.num_results,
			use_autoprompt: Some(true),
			contents: ExaContentsConfig { text: true, highlights: true },
		};
		let exa_response: ExaSearchResponse = self.post_json(&format!("{base_url}/search"), Some(api_key), "Exa", &request_body).await?;
		let results: Vec<WebsearchResult> = exa_response
			.results
			.into_iter()
			.map(|r| WebsearchResult {
				title: r.title,
				url: r.url,
				description: r.text,
			})
			.collect();
		Ok(Self::format_results(&results, "exa", false))
	}

	async fn execute_crawl_exa(&self, input: &CrawlInput, api_key: &str, base_url: &str) -> Result<Value, ToolError> {
		let request_body = ExaContentsRequest {
			ids: vec![input.url.clone()],
			text: true,
		};
		let exa_response: ExaContentsResponse = self.post_json(&format!("{base_url}/contents"), Some(api_key), "Exa", &request_body).await?;
		let results: Vec<WebsearchResult> = exa_response
			.results
			.into_iter()
			.map(|r| WebsearchResult {
				title: r.title,
				url: r.url,
				description: Some(r.text),
			})
			.collect();
		Ok(Self::format_results(&results, "exa", true))
	}

	async fn execute_tavily(&self, input: &WebsearchInput, api_key: &str) -> Result<Value, ToolError> {
		let request_body = TavilySearchRequest {
			api_key: api_key.to_string(),
			query: input.query.clone(),
			max_results: input.num_results,
			include_answer: true,
			include_raw_content: true,
		};
		let tavily_response: TavilySearchResponse = self.post_json(TAVILY_API_URL, None, "Tavily", &request_body).await?;
		let results: Vec<WebsearchResult> = tavily_response
			.results
			.into_iter()
			.map(|r| WebsearchResult {
				title: r.title,
				url: r.url,
				description: r.content,
			})
			.collect();
		Ok(Self::format_results(&results, "tavily", false))
	}

	async fn execute_crawl_tavily(&self, input: &CrawlInput, api_key: &str) -> Result<Value, ToolError> {
		let request_body = TavilyExtractRequest {
			api_key: api_key.to_string(),
			urls: vec![input.url.clone()],
			include_images: false,
		};
		let tavily_response: TavilyExtractResponse = self.post_json(TAVILY_EXTRACT_URL, None, "Tavily Extract", &request_body).await?;
		let results: Vec<WebsearchResult> = tavily_response
			.results
			.into_iter()
			.map(|r| WebsearchResult {
				title: None,
				url: r.url,
				description: r.raw_content,
			})
			.collect();
		Ok(Self::format_results(&results, "tavily", true))
	}
}

#[async_trait]
impl ToolExecutor for WebsearchExecutor {
	async fn execute(&self, input: Value, ctx: &ToolContext) -> Result<Value, ToolError> {
		let function = match ctx.function_name.as_deref() {
			Some("search" | "websearch") | None => "search",
			Some("crawl") => "crawl",
			Some(other) => return Err(ToolError::ExecutionFailed(format!("Unknown function: {other}"))),
		};

		let api_key = ctx
			.settings
			.get("api_key")
			.and_then(Value::as_str)
			.ok_or_else(|| ToolError::MissingSetting("api_key".to_string()))?;

		let provider = ctx.settings.get("provider").and_then(Value::as_str).unwrap_or("exa");
		let exa_url = exa_base_url(ctx.settings.get("region").and_then(Value::as_str));

		match function {
			"crawl" => {
				let crawl_input: CrawlInput = serde_json::from_value(input).map_err(|e| ToolError::InvalidInput(format!("Invalid input: {e}")))?;
				if provider == "tavily" {
					self.execute_crawl_tavily(&crawl_input, api_key).await
				} else {
					self.execute_crawl_exa(&crawl_input, api_key, exa_url).await
				}
			}
			_ => {
				let search_input: WebsearchInput = serde_json::from_value(input).map_err(|e| ToolError::InvalidInput(format!("Invalid input: {e}")))?;
				if provider == "tavily" {
					self.execute_tavily(&search_input, api_key).await
				} else {
					self.execute_exa(&search_input, api_key, exa_url).await
				}
			}
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use axum::{Router, http::HeaderMap, routing::post};
	use tokio::net::TcpListener;

	#[test]
	fn format_results_omits_mode_for_search_and_includes_it_for_crawl() {
		let items = vec![WebsearchResult {
			title: Some("Example".to_string()),
			url: "https://example.com".to_string(),
			description: Some("Snippet".to_string()),
		}];
		let search = WebsearchExecutor::format_results(&items, "exa", false);
		assert_eq!(search["count"], 1);
		assert_eq!(search["provider"], "exa");
		assert!(search.get("mode").is_none());

		let crawl = WebsearchExecutor::format_results(&items, "tavily", true);
		assert_eq!(crawl["count"], 1);
		assert_eq!(crawl["provider"], "tavily");
		assert_eq!(crawl["mode"], "crawl");
	}

	#[tokio::test]
	async fn post_json_preserves_headers_and_error_prefixes() {
		let app = Router::new()
			.route(
				"/ok",
				post(|headers: HeaderMap| async move {
					let auth = headers.get("authorization").and_then(|v| v.to_str().ok()).map(str::to_owned);
					axum::Json(json!({"auth": auth}))
				}),
			)
			.route("/err", post(|| async { (axum::http::StatusCode::BAD_GATEWAY, "upstream down") }))
			.route("/bad-json", post(|| async { "not-json" }));

		let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind test server");
		let addr = listener.local_addr().expect("local addr");
		let server = tokio::spawn(async move {
			let _ = axum::serve(listener, app).await;
		});

		let executor = WebsearchExecutor::new().expect("executor");
		let base = format!("http://{addr}");

		let with_auth: Value = executor.post_json(&format!("{base}/ok"), Some("secret"), "Exa", &json!({})).await.expect("exa ok");
		assert_eq!(with_auth["auth"], "Bearer secret");

		let without_auth: Value = executor.post_json(&format!("{base}/ok"), None, "Tavily", &json!({})).await.expect("tavily ok");
		assert!(without_auth["auth"].is_null());

		let status_err = executor.post_json::<Value, Value>(&format!("{base}/err"), None, "Tavily Extract", &json!({})).await.unwrap_err();
		assert!(matches!(status_err, ToolError::HttpError(ref msg) if msg.starts_with("Tavily Extract API error 502")));

		let parse_err = executor.post_json::<Value, Value>(&format!("{base}/bad-json"), Some("k"), "Exa", &json!({})).await.unwrap_err();
		assert!(matches!(parse_err, ToolError::ExecutionFailed(ref msg) if msg.starts_with("Failed to parse Exa response:")));

		server.abort();
	}

	#[tokio::test]
	async fn execute_rejects_invalid_inputs_for_search_and_crawl() {
		let executor = WebsearchExecutor::new().expect("executor");
		let search_ctx = ToolContext {
			user_id: None,
			settings: json!({"api_key": "k", "provider": "exa"}),
			timeout_ms: None,
			function_name: Some("search".to_string()),
			db: None,
			budget_ledger: None,
			chat_id: None,
		};
		let err = executor.execute(json!({"wrong": 1}), &search_ctx).await.unwrap_err();
		assert!(matches!(err, ToolError::InvalidInput(ref msg) if msg.starts_with("Invalid input:")));

		let crawl_ctx = ToolContext {
			function_name: Some("crawl".to_string()),
			settings: json!({"api_key": "k", "provider": "tavily"}),
			..search_ctx
		};
		let err = executor.execute(json!({"wrong": 1}), &crawl_ctx).await.unwrap_err();
		assert!(matches!(err, ToolError::InvalidInput(ref msg) if msg.starts_with("Invalid input:")));
	}
}
