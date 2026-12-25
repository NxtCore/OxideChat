use async_trait::async_trait;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::Duration;

use super::super::executor::{ToolContext, ToolError, ToolExecutor};
use super::super::http::MAX_TOOL_RESPONSE_BYTES;
use crate::i18n::Language;
use crate::types::UserPreferences;
use crate::utils::outbound::read_limited;

const STAAN_SEARCH_URL: &str = "https://api.staan.ai/v2/search/web";
const STAAN_FETCH_URL: &str = "https://api.staan.ai/v1/fetch";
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
struct StaanSearchRequest<'a> {
	q: &'a str,
	market: &'static str,
	#[serde(skip_serializing_if = "Option::is_none")]
	count: Option<u32>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct StaanSearchResponse {
	web: StaanWebResults,
}

#[derive(Debug, Deserialize)]
struct StaanWebResults {
	results: Vec<StaanResult>,
}

#[derive(Debug, Deserialize)]
struct StaanResult {
	title: Option<String>,
	url: String,
	snippet: Option<String>,
}

#[derive(Debug, Serialize)]
struct StaanFetchRequest<'a> {
	urls: [&'a str; 1],
}

#[derive(Debug, Deserialize)]
pub(crate) struct StaanFetchResponse {
	results: Vec<StaanPage>,
	errors: Vec<StaanFetchError>,
}

#[derive(Debug, Deserialize)]
struct StaanPage {
	url: String,
	title: Option<String>,
	content: Option<String>,
}

#[derive(Debug, Deserialize)]
struct StaanFetchError {
	message: String,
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

/// Returns the Staan market for a language; without one Staan searches the French market.
#[must_use]
pub fn staan_market(language: Language) -> &'static str {
	match language {
		Language::En => "en-us",
		Language::De => "de-de",
	}
}

impl StaanSearchResponse {
	/// The results, each described by its preview.
	pub(crate) fn into_results(self) -> Vec<WebsearchResult> {
		self.web.results.into_iter().map(WebsearchResult::from).collect()
	}
}

impl StaanFetchResponse {
	/// The fetched pages.
	///
	/// # Errors
	///
	/// Returns Staan's message when it could not fetch the page, which it reports in a successful response.
	pub(crate) fn into_results(self) -> Result<Vec<WebsearchResult>, ToolError> {
		if let Some(error) = self.errors.into_iter().next() {
			return Err(ToolError::ExecutionFailed(format!("Staan could not fetch the page: {}", error.message)));
		}
		Ok(self.results.into_iter().map(WebsearchResult::from).collect())
	}
}

impl From<StaanResult> for WebsearchResult {
	fn from(r: StaanResult) -> Self {
		Self {
			title: r.title,
			url: r.url,
			description: r.snippet,
		}
	}
}

impl From<StaanPage> for WebsearchResult {
	fn from(r: StaanPage) -> Self {
		Self {
			title: r.title,
			url: r.url,
			description: r.content,
		}
	}
}

impl From<ExaResult> for WebsearchResult {
	fn from(r: ExaResult) -> Self {
		Self {
			title: r.title,
			url: r.url,
			description: r.text,
		}
	}
}

impl From<ExaContentResult> for WebsearchResult {
	fn from(r: ExaContentResult) -> Self {
		Self {
			title: r.title,
			url: r.url,
			description: Some(r.text),
		}
	}
}

impl From<TavilyResult> for WebsearchResult {
	fn from(r: TavilyResult) -> Self {
		Self {
			title: r.title,
			url: r.url,
			description: r.content,
		}
	}
}

impl From<TavilyExtractResult> for WebsearchResult {
	fn from(r: TavilyExtractResult) -> Self {
		Self {
			title: None,
			url: r.url,
			description: r.raw_content,
		}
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

	pub(crate) async fn post_json<Req, Res>(&self, url: &str, bearer_key: Option<&str>, error_label: &str, body: &Req) -> Result<Res, ToolError>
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
		let body = read_limited(response, MAX_TOOL_RESPONSE_BYTES)
			.await
			.map_err(|e| ToolError::HttpError(format!("{error_label} API response could not be read: {e}")))?;
		if !status.is_success() {
			return Err(ToolError::HttpError(format!("{error_label} API error {status}: {}", String::from_utf8_lossy(&body))));
		}

		serde_json::from_slice(&body).map_err(|e| ToolError::ExecutionFailed(format!("Failed to parse {error_label} response: {e}")))
	}

	pub(crate) fn format_results(results: &[WebsearchResult], provider: &str, crawl: bool) -> Value {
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

	async fn execute_staan(&self, input: &WebsearchInput, api_key: &str, ctx: &ToolContext) -> Result<Value, ToolError> {
		let preferred = match (&ctx.db, &ctx.user_id) {
			(Some(db), Some(user_id)) => UserPreferences::language_for(db, user_id)
				.await
				.map_err(|e| ToolError::Internal(format!("Failed to load the user's language: {e}")))?,
			_ => None,
		};
		let request_body = StaanSearchRequest {
			q: &input.query,
			market: staan_market(preferred.unwrap_or_else(Language::current)),
			count: input.num_results,
		};
		let response: StaanSearchResponse = self.post_json(STAAN_SEARCH_URL, Some(api_key), "Staan", &request_body).await?;
		Ok(Self::format_results(&response.into_results(), "staan", false))
	}

	async fn execute_crawl_staan(&self, input: &CrawlInput, api_key: &str) -> Result<Value, ToolError> {
		let request_body = StaanFetchRequest { urls: [&input.url] };
		let response: StaanFetchResponse = self.post_json(STAAN_FETCH_URL, Some(api_key), "Staan Fetch", &request_body).await?;
		Ok(Self::format_results(&response.into_results()?, "staan", true))
	}

	async fn execute_exa(&self, input: &WebsearchInput, api_key: &str, base_url: &str) -> Result<Value, ToolError> {
		let request_body = ExaSearchRequest {
			query: input.query.clone(),
			num_results: input.num_results,
			use_autoprompt: Some(true),
			contents: ExaContentsConfig { text: true, highlights: true },
		};
		let exa_response: ExaSearchResponse = self.post_json(&format!("{base_url}/search"), Some(api_key), "Exa", &request_body).await?;
		let results: Vec<WebsearchResult> = exa_response.results.into_iter().map(WebsearchResult::from).collect();
		Ok(Self::format_results(&results, "exa", false))
	}

	async fn execute_crawl_exa(&self, input: &CrawlInput, api_key: &str, base_url: &str) -> Result<Value, ToolError> {
		let request_body = ExaContentsRequest {
			ids: vec![input.url.clone()],
			text: true,
		};
		let exa_response: ExaContentsResponse = self.post_json(&format!("{base_url}/contents"), Some(api_key), "Exa", &request_body).await?;
		let results: Vec<WebsearchResult> = exa_response.results.into_iter().map(WebsearchResult::from).collect();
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
		let results: Vec<WebsearchResult> = tavily_response.results.into_iter().map(WebsearchResult::from).collect();
		Ok(Self::format_results(&results, "tavily", false))
	}

	async fn execute_crawl_tavily(&self, input: &CrawlInput, api_key: &str) -> Result<Value, ToolError> {
		let request_body = TavilyExtractRequest {
			api_key: api_key.to_string(),
			urls: vec![input.url.clone()],
			include_images: false,
		};
		let tavily_response: TavilyExtractResponse = self.post_json(TAVILY_EXTRACT_URL, None, "Tavily Extract", &request_body).await?;
		let results: Vec<WebsearchResult> = tavily_response.results.into_iter().map(WebsearchResult::from).collect();
		Ok(Self::format_results(&results, "tavily", true))
	}
}

fn unknown_provider(provider: &str) -> ToolError {
	ToolError::ExecutionFailed(format!("Unknown web search provider: {provider}"))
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

		let provider = ctx
			.settings
			.get("provider")
			.and_then(Value::as_str)
			.ok_or_else(|| ToolError::MissingSetting("provider".to_string()))?;
		let exa_url = exa_base_url(ctx.settings.get("region").and_then(Value::as_str));

		match function {
			"crawl" => {
				let crawl_input: CrawlInput = serde_json::from_value(input).map_err(|e| ToolError::InvalidInput(format!("Invalid input: {e}")))?;
				match provider {
					"staan" => self.execute_crawl_staan(&crawl_input, api_key).await,
					"tavily" => self.execute_crawl_tavily(&crawl_input, api_key).await,
					"exa" => self.execute_crawl_exa(&crawl_input, api_key, exa_url).await,
					other => Err(unknown_provider(other)),
				}
			}
			_ => {
				let search_input: WebsearchInput = serde_json::from_value(input).map_err(|e| ToolError::InvalidInput(format!("Invalid input: {e}")))?;
				match provider {
					"staan" => self.execute_staan(&search_input, api_key, ctx).await,
					"tavily" => self.execute_tavily(&search_input, api_key).await,
					"exa" => self.execute_exa(&search_input, api_key, exa_url).await,
					other => Err(unknown_provider(other)),
				}
			}
		}
	}
}
