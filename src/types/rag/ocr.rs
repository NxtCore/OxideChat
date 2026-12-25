//! Document reading (OCR) for managed knowledge uploads: scanned PDF pages and images are read by an OCR model (Mistral OCR, through Omniference's `ocr` request kind) or by a chat model that takes images or PDFs.

use super::models::{ModelKind, model_kind, model_ref, reserve};
use super::{ModelTargets, OcrMode, RagConfig, RagError};
use crate::types::{JobState, TokenEstimate, UnitEstimate};
use crate::utils::extract;
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use futures_util::StreamExt;
use omniference::stream::{FinishReason, StreamEvent};
use omniference::types::{ChatRequestIR, ContentPart, Message as OmniMessage, Modality, OcrDocument, OcrRequestIR, Role};
use sqlx::PgPool;
use std::collections::BTreeMap;
use uuid::Uuid;

/// The instructions a vision model reads pages with, unless the admin changed them.
pub const DEFAULT_OCR_PROMPT: &str = "You transcribe document pages into Markdown.
- Write down every word exactly as it appears, in reading order. Never summarize, translate, shorten or correct anything.
- Keep the structure: headings as Markdown headings, lists as lists, tables as Markdown tables with every row and column.
- Describe each figure, chart or photo in one line in square brackets, for example [Figure: bar chart of sales per quarter].
- Start every page with a line <!-- page N -->, using the page numbers you are told.
- Reply with the transcription only, without any comment.";

/// Pages a vision model reads in one request.
const VISION_BATCH_PAGES: usize = 10;

/// A page with fewer visible characters than this is read again in `fallback` mode.
const MIN_PAGE_CHARS: usize = 32;

const VISION_INPUT_TOKENS_PER_PAGE: u64 = 1_600;
const VISION_OUTPUT_TOKENS_PER_PAGE: u64 = 1_200;

/// How a model reads documents.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OcrReader {
	/// A dedicated OCR model: whole PDFs or selected pages, and images.
	Ocr,
	/// A chat model with image input; `pdf` when it also takes PDFs.
	Vision { pdf: bool },
}

impl OcrReader {
	fn of(kind: &ModelKind) -> Option<Self> {
		let accepts = |code: &str| kind.input_modalities.iter().any(|modality| modality == code);
		match kind.model_type {
			"ocr" => Some(Self::Ocr),
			"chat" if accepts("IMAGE") => Some(Self::Vision { pdf: accepts("FILE") }),
			_ => None,
		}
	}

	const fn reads_pdfs(self) -> bool {
		matches!(self, Self::Ocr | Self::Vision { pdf: true })
	}
}

/// Checks that `model_id` is an enabled OCR model or a chat model that takes images.
///
/// # Errors
///
/// Returns `ModelUnavailable`, `NotOcrModel` or a database error.
pub async fn check_ocr_model(pool: &PgPool, model_id: &Uuid) -> Result<OcrReader, RagError> {
	OcrReader::of(&model_kind(pool, model_id).await?).ok_or(RagError::NotOcrModel)
}

/// Who reads: the server state and the user every reading request is reserved against and billed to.
#[derive(Clone, Copy)]
pub struct OcrBilling<'a> {
	pub state: &'a JobState,
	pub user_id: &'a Uuid,
}

/// The configured document reader, when OCR is on and the knowledge base's model restriction allows its model.
pub struct OcrPlan {
	pub mode: OcrMode,
	pub reader: OcrReader,
	kind: ModelKind,
	prompt: String,
	knowledge_base_id: Uuid,
}

impl OcrPlan {
	/// The reader for a knowledge base; `None` while OCR is off, its model is gone or not allowed by the base's model restriction.
	///
	/// # Errors
	///
	/// Returns a database error.
	pub async fn load(pool: &PgPool, config: &RagConfig, knowledge_base_id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		let Some(model_id) = config.ocr_model_id.filter(|_| config.ocr_mode != OcrMode::Off) else {
			return Ok(None);
		};
		let kind = match model_kind(pool, &model_id).await {
			Ok(kind) => kind,
			Err(RagError::Database(error)) => return Err(error),
			Err(_) => return Ok(None),
		};
		let Some(reader) = OcrReader::of(&kind) else {
			return Ok(None);
		};
		if !allowed(pool, knowledge_base_id, &model_id).await? {
			return Ok(None);
		}
		Ok(Some(Self {
			mode: config.ocr_mode,
			reader,
			kind,
			prompt: config.ocr_system_prompt.clone().unwrap_or_else(|| DEFAULT_OCR_PROMPT.to_owned()),
			knowledge_base_id: *knowledge_base_id,
		}))
	}

	async fn check_allowed(&self, pool: &PgPool) -> Result<(), RagError> {
		if allowed(pool, &self.knowledge_base_id, &self.kind.model.id).await? { Ok(()) } else { Err(RagError::OcrUnavailable) }
	}

	/// Reads an image as Markdown, billed to `user_id` as `rag_ocr`.
	///
	/// # Errors
	///
	/// Returns why the budget or the provider refused it, or that nothing was read.
	pub async fn read_image(&self, billing: OcrBilling<'_>, mime: &str, bytes: &[u8]) -> Result<String, RagError> {
		let url = format!("data:{mime};base64,{}", BASE64.encode(bytes));
		let text = match self.reader {
			OcrReader::Ocr => self.ocr(billing, OcrDocument::Image { url }, None, 1).await?.into_values().collect::<Vec<_>>().join("\n\n"),
			OcrReader::Vision { .. } => {
				let part = ContentPart::ImageUrl { url, mime: Some(mime.to_owned()) };
				let (text, cut_off) = self.vision(billing, part, "Transcribe this image.", 1).await?;
				if cut_off {
					return Err(RagError::OcrFailed("cut_off".to_owned()));
				}
				text
			}
		};
		let text = text.replace('\0', "");
		if text.trim().is_empty() { Err(RagError::OcrFailed("no text".to_owned())) } else { Ok(text) }
	}

	/// The pages of a PDF this plan reads, see [`pages_to_read`].
	#[must_use]
	pub fn pages_to_read(&self, pages: &[String]) -> Vec<u32> {
		pages_to_read(self.mode, self.reader, pages)
	}

	/// Reads the 1-based `pages` of a PDF, billed to `user_id` as `rag_ocr`; returns the Markdown of each page read, and why reading stopped early,
	/// when the budget, the provider or the PDF cutter refused a batch (the pages read before it are kept).
	pub async fn read_pdf_pages(&self, billing: OcrBilling<'_>, bytes: &[u8], pages: &[u32]) -> (BTreeMap<u32, String>, Option<RagError>) {
		match self.reader {
			OcrReader::Ocr => {
				let url = format!("data:application/pdf;base64,{}", BASE64.encode(bytes));
				let zero_based = pages.iter().map(|page| page.saturating_sub(1)).collect();
				match self.ocr(billing, OcrDocument::Document { url }, Some(zero_based), pages.len()).await {
					Ok(read) => (read.into_iter().map(|(index, text)| (index + 1, text)).filter(|(page, _)| pages.contains(page)).collect(), None),
					Err(error) => (BTreeMap::new(), Some(error)),
				}
			}
			OcrReader::Vision { .. } => {
				let mut read = BTreeMap::new();
				for batch in pages.chunks(VISION_BATCH_PAGES) {
					match self.vision_pages(billing, bytes, batch, true).await {
						Ok(batch) => read.extend(batch),
						Err(error) => return (read, Some(error)),
					}
				}
				(read, None)
			}
		}
	}

	async fn vision_pages(&self, billing: OcrBilling<'_>, bytes: &[u8], batch: &[u32], may_split: bool) -> Result<BTreeMap<u32, String>, RagError> {
		let subset = extract::pdf_subset(bytes, batch).await.map_err(|error| RagError::OcrFailed(error.reason().to_owned()))?;
		let part = ContentPart::File {
			file_id: None,
			filename: Some("pages.pdf".to_owned()),
			file_data: Some(format!("data:application/pdf;base64,{}", BASE64.encode(&subset))),
		};
		let numbers = batch.iter().map(u32::to_string).collect::<Vec<_>>().join(", ");
		let instruction = format!("The attached PDF holds pages {numbers} of the document, in this order. Start each page with <!-- page N --> using these numbers.");
		let (text, cut_off) = self.vision(billing, part, &instruction, batch.len()).await?;
		if cut_off && may_split && batch.len() > 1 {
			let (first, second) = batch.split_at(batch.len() / 2);
			let mut read = Box::pin(self.vision_pages(billing, bytes, first, false)).await?;
			read.extend(Box::pin(self.vision_pages(billing, bytes, second, false)).await?);
			return Ok(read);
		}
		if cut_off {
			return Err(RagError::OcrFailed("cut_off".to_owned()));
		}
		Ok(assign_pages(&text, batch))
	}

	async fn ocr(&self, billing: OcrBilling<'_>, document: OcrDocument, pages: Option<Vec<u32>>, page_count: usize) -> Result<BTreeMap<u32, String>, RagError> {
		let estimate = TokenEstimate {
			units: UnitEstimate {
				requests: 1,
				pages: u32::try_from(page_count).unwrap_or(u32::MAX),
				..UnitEstimate::default()
			},
			..TokenEstimate::text(0, 0)
		};
		self.check_allowed(&billing.state.db).await?;
		let (admission, metadata) = reserve(billing.state, billing.user_id, &self.kind.model, estimate, "rag_ocr").await?;
		let request = OcrRequestIR {
			model: model_ref(&self.kind.model, &self.kind.provider).await?,
			document,
			pages,
			raw_request: None,
			metadata,
		};
		let response = crate::ai::get().ocr(request).await.map_err(|error| RagError::OcrFailed(error.to_string()))?;
		drop(admission);
		Ok(response.pages.into_iter().map(|page| (page.index, page.markdown)).collect())
	}

	async fn vision(&self, billing: OcrBilling<'_>, part: ContentPart, instruction: &str, pages: usize) -> Result<(String, bool), RagError> {
		let pages = pages as u64;
		let input = TokenEstimate::input_for_bytes((self.prompt.len() + instruction.len()) as u64).saturating_add(pages.saturating_mul(VISION_INPUT_TOKENS_PER_PAGE));
		let mut estimate = TokenEstimate::text(input, pages.saturating_mul(VISION_OUTPUT_TOKENS_PER_PAGE));
		estimate.units.requests = 1;
		self.check_allowed(&billing.state.db).await?;
		let (admission, metadata) = reserve(billing.state, billing.user_id, &self.kind.model, estimate, "rag_ocr").await?;
		let mut ir = ChatRequestIR {
			model: model_ref(&self.kind.model, &self.kind.provider).await?,
			stream: true,
			..ChatRequestIR::default()
		};
		ir.model.input_modalities = self.kind.input_modalities.iter().filter_map(|code| Modality::from_code(code)).collect();
		ir.sampling.temperature = Some(0.0);
		ir.metadata.extend(metadata);
		ir.messages = vec![
			OmniMessage {
				role: Role::System,
				parts: vec![ContentPart::Text(self.prompt.clone())],
				name: None,
				is_error: None,
			},
			OmniMessage {
				role: Role::User,
				parts: vec![part, ContentPart::Text(instruction.to_owned())],
				name: None,
				is_error: None,
			},
		];
		let mut stream = crate::ai::get().chat(ir).await.map_err(|error| RagError::OcrFailed(error.to_string()))?;
		let mut text = String::new();
		let mut cut_off = false;
		while let Some(event) = stream.next().await {
			match event {
				StreamEvent::TextDelta { content } => text.push_str(&content),
				StreamEvent::Finish { reason } => cut_off = reason == FinishReason::Length,
				StreamEvent::Error { message, .. } => return Err(RagError::OcrFailed(message)),
				StreamEvent::Done => break,
				_ => {}
			}
		}
		drop(admission);
		Ok((text, cut_off))
	}
}

async fn allowed(pool: &PgPool, knowledge_base_id: &Uuid, model_id: &Uuid) -> Result<bool, sqlx::Error> {
	let targets = ModelTargets::load(pool, std::slice::from_ref(knowledge_base_id)).await?.remove(knowledge_base_id).unwrap_or_default();
	ModelTargets::allow_outright(pool, std::slice::from_ref(&targets), model_id).await
}

/// The 1-based PDF pages `reader` reads in `mode`: every page in `always` mode, else those with almost no text; none for a model that cannot take PDFs.
#[must_use]
pub fn pages_to_read(mode: OcrMode, reader: OcrReader, pages: &[String]) -> Vec<u32> {
	if !reader.reads_pdfs() || mode == OcrMode::Off {
		return Vec::new();
	}
	let sparse = |page: &String| page.chars().filter(|c| !c.is_whitespace()).count() < MIN_PAGE_CHARS;
	(1..)
		.zip(pages)
		.filter(|(_, page)| mode == OcrMode::Always || sparse(page))
		.map(|(number, _)| number)
		.collect()
}

/// Splits a vision model's transcription of `batch` at its page markers; text without markers belongs to the first page.
#[must_use]
pub fn assign_pages(text: &str, batch: &[u32]) -> BTreeMap<u32, String> {
	let mut read: BTreeMap<u32, String> = BTreeMap::new();
	let mut current = batch.first().copied();
	for line in text.lines() {
		if let Some(page) = extract::parse_page_marker(line).and_then(|page| u32::try_from(page).ok()).filter(|page| batch.contains(page)) {
			current = Some(page);
			read.entry(page).or_default();
			continue;
		}
		if let Some(page) = current {
			let entry = read.entry(page).or_default();
			entry.push_str(line);
			entry.push('\n');
		}
	}
	read.into_iter().map(|(page, text)| (page, text.trim().to_owned())).filter(|(_, text)| !text.is_empty()).collect()
}
