//! Text extraction for uploaded files (chat attachments and knowledge documents).
//!
//! HTML and PDF parsers run in a child process (this binary with the `extract` subcommand) with a time
//! and memory limit and no environment, so a hanging parser or a compression bomb is killed instead of
//! taking the server down.

use crate::types::files::FileError;
use std::io::{Read, Write};
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::Semaphore;

/// Largest file a user may attach.
pub const MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024;

/// Largest text an attachment may yield.
pub const MAX_TEXT_BYTES: usize = 8 * 1024 * 1024;

/// The command-line argument that starts the extraction child process.
pub const SUBCOMMAND: &str = "extract";

const PDF_PAGES_ARG: &str = "pdf-pages";

const MAX_SUBSET_BYTES: usize = 2 * MAX_UPLOAD_BYTES;

const TIMEOUT: Duration = Duration::from_secs(30);

const MAX_CONCURRENT_CHILDREN: usize = 4;

static CHILD_SLOTS: Semaphore = Semaphore::const_new(MAX_CONCURRENT_CHILDREN);

#[cfg(target_os = "linux")]
const MEMORY_LIMIT_BYTES: libc::rlim_t = 1024 * 1024 * 1024;

const HTML_WIDTH: usize = 1000;

const TEXT_EXTENSIONS: &[&str] = &[
	"txt", "md", "markdown", "csv", "tsv", "json", "jsonl", "yaml", "yml", "xml", "log", "ini", "toml", "sql", "rs", "py", "js", "mjs", "ts", "tsx", "jsx", "vue", "go",
	"java", "kt", "c", "h", "cpp", "hpp", "cs", "rb", "php", "sh", "css", "scss", "swift",
];

/// How a file is turned into text.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DocumentKind {
	Text,
	Html,
	Pdf,
}

impl DocumentKind {
	/// The kind of a file from its extension; a PDF must also start like one.
	#[must_use]
	pub fn detect(filename: &str, bytes: &[u8]) -> Option<Self> {
		let extension = Path::new(filename).extension()?.to_str()?.to_ascii_lowercase();
		match extension.as_str() {
			"pdf" => bytes.starts_with(b"%PDF-").then_some(Self::Pdf),
			"html" | "htm" => Some(Self::Html),
			other if TEXT_EXTENSIONS.contains(&other) => Some(Self::Text),
			_ => None,
		}
	}

	/// The media type the attachment is stored with.
	#[must_use]
	pub const fn mime_type(self) -> &'static str {
		match self {
			Self::Text => "text/plain",
			Self::Html => "text/html",
			Self::Pdf => "application/pdf",
		}
	}

	/// The kind a stored media type belongs to.
	#[must_use]
	pub fn from_mime(mime: &str) -> Option<Self> {
		[Self::Text, Self::Html, Self::Pdf].into_iter().find(|kind| kind.mime_type() == mime)
	}

	const fn arg(self) -> &'static str {
		match self {
			Self::Text => "text",
			Self::Html => "html",
			Self::Pdf => "pdf",
		}
	}

	fn from_arg(arg: &str) -> Option<Self> {
		[Self::Text, Self::Html, Self::Pdf].into_iter().find(|kind| kind.arg() == arg)
	}
}

/// Extracts the text of an uploaded file; PDF pages are marked with `<!-- page N -->`.
///
/// # Errors
///
/// Returns an [`FileError`] when the file is not text, cannot be parsed in time, or yields no or too much text.
pub async fn extract(kind: DocumentKind, bytes: &[u8]) -> Result<String, FileError> {
	let text = match kind {
		DocumentKind::Text => decode_text(bytes)?,
		DocumentKind::Html | DocumentKind::Pdf => run_child(kind.arg(), bytes).await?,
	};
	checked_text(&text)
}

/// The text with its surrounding whitespace trimmed, refused when it holds nothing but page markers or is too long.
///
/// # Errors
///
/// Returns `Empty` or `TextTooLong`.
pub fn checked_text(text: &str) -> Result<String, FileError> {
	let text = text.trim();
	if text.lines().all(|line| line.trim().is_empty() || is_page_line(line)) {
		return Err(FileError::Empty);
	}
	if text.len() > MAX_TEXT_BYTES {
		return Err(FileError::TextTooLong);
	}
	Ok(text.to_owned())
}

/// The text of every page of a PDF, also of pages without any; page `i + 1` is at index `i`.
///
/// # Errors
///
/// Returns an [`FileError`] when the PDF cannot be parsed in time or yields too much text.
pub async fn pdf_pages(bytes: &[u8]) -> Result<Vec<String>, FileError> {
	Ok(split_pages(&run_child(DocumentKind::Pdf.arg(), bytes).await?))
}

/// A PDF with only the 1-based `pages` of `bytes`, in that order, cut in the child process.
///
/// # Errors
///
/// Returns an [`FileError`] when the PDF cannot be read or cut in time.
pub async fn pdf_subset(bytes: &[u8], pages: &[u32]) -> Result<Vec<u8>, FileError> {
	let list = pages.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
	run_child_bytes(&[PDF_PAGES_ARG, &list], bytes, MAX_SUBSET_BYTES).await
}

/// Splits extracted PDF text at its page marker lines; text before the first marker is dropped.
#[must_use]
pub fn split_pages(text: &str) -> Vec<String> {
	let mut pages: Vec<String> = Vec::new();
	for line in text.lines() {
		if is_page_line(line) {
			pages.push(String::new());
		} else if let Some(page) = pages.last_mut() {
			page.push_str(line);
			page.push('\n');
		}
	}
	pages.iter().map(|page| page.trim().to_owned()).collect()
}

/// Page texts marked with `<!-- page N -->` the way PDF extraction marks them.
#[must_use]
pub fn join_pages(pages: &[String]) -> String {
	pages
		.iter()
		.enumerate()
		.map(|(index, page)| format!("<!-- page {} -->\n{}", index + 1, escape_markers(page.trim())))
		.collect::<Vec<_>>()
		.join("\n\n")
}

/// Page text whose own lines that look like page markers are escaped, so only the marker lines written here split pages.
fn escape_markers(text: &str) -> String {
	text.lines().map(|line| if is_page_line(line) { format!("\\{line}") } else { line.to_owned() }).collect::<Vec<_>>().join("\n")
}

fn is_page_line(line: &str) -> bool {
	let line = line.trim();
	line.starts_with("<!-- page ") && line.ends_with("-->")
}

/// The media type of a PNG, JPEG, WebP or GIF image, judged by its extension and its first bytes.
#[must_use]
pub fn image_mime(filename: &str, bytes: &[u8]) -> Option<&'static str> {
	let extension = Path::new(filename).extension()?.to_str()?.to_ascii_lowercase();
	match extension.as_str() {
		"png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n").then_some("image/png"),
		"jpg" | "jpeg" => bytes.starts_with(&[0xFF, 0xD8, 0xFF]).then_some("image/jpeg"),
		"webp" => (bytes.len() > 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP").then_some("image/webp"),
		"gif" => (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")).then_some("image/gif"),
		_ => None,
	}
}

/// The highest `<!-- page N -->` marker in extracted text.
#[must_use]
pub fn page_count(text: &str) -> Option<i32> {
	text.lines().filter_map(parse_page_marker).max()
}

/// The 1-based page number of a `<!-- page N -->` marker line.
#[must_use]
pub fn parse_page_marker(line: &str) -> Option<i32> {
	let inner = line.trim().strip_prefix("<!-- page ")?.strip_suffix(" -->")?;
	inner.trim().parse::<i32>().ok().filter(|page| *page > 0)
}

fn decode_text(bytes: &[u8]) -> Result<String, FileError> {
	let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
	if bytes.contains(&0) {
		return Err(FileError::NotText);
	}
	let text = std::str::from_utf8(bytes).map_err(|_| FileError::NotText)?;
	Ok(text.replace("\r\n", "\n").replace('\r', "\n"))
}

async fn run_child(arg: &str, bytes: &[u8]) -> Result<String, FileError> {
	let output = run_child_bytes(&[arg], bytes, MAX_TEXT_BYTES).await?;
	String::from_utf8(output).map_err(|_| FileError::ExtractFailed)
}

async fn run_child_bytes(args: &[&str], bytes: &[u8], limit: usize) -> Result<Vec<u8>, FileError> {
	let _slot = tokio::time::timeout(TIMEOUT, CHILD_SLOTS.acquire())
		.await
		.map_err(|_| FileError::Busy)?
		.map_err(|_| FileError::ExtractFailed)?;
	let exe = std::env::current_exe().map_err(|error| {
		tracing::error!(%error, "could not find the server binary for text extraction");
		FileError::ExtractFailed
	})?;
	let mut child = Command::new(exe)
		.arg(SUBCOMMAND)
		.args(args)
		.env_clear()
		// Prevent mimalloc from pre-reserving a 1 GiB virtual arena before RLIMIT_AS is applied on Linux.
		.env("MIMALLOC_DISALLOW_ARENA_ALLOC", "1")
		.stdin(Stdio::piped())
		.stdout(Stdio::piped())
		.stderr(Stdio::null())
		.kill_on_drop(true)
		.spawn()
		.map_err(|error| {
			tracing::error!(%error, "could not start the text extraction process");
			FileError::ExtractFailed
		})?;
	let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
		return Err(FileError::ExtractFailed);
	};
	let work = async {
		let write = async {
			let _ = stdin.write_all(bytes).await;
			drop(stdin);
		};
		let mut output = Vec::new();
		let mut limited = stdout.take(limit as u64 + 1);
		let read = limited.read_to_end(&mut output);
		let ((), read) = tokio::join!(write, read);
		read.map_err(|_| FileError::ExtractFailed)?;
		if output.len() > limit {
			return Err(FileError::TextTooLong);
		}
		let status = child.wait().await.map_err(|_| FileError::ExtractFailed)?;
		if !status.success() {
			tracing::warn!(?status, "text extraction process failed");
			return Err(FileError::ExtractFailed);
		}
		Ok(output)
	};
	tokio::time::timeout(TIMEOUT, work).await.map_err(|_| FileError::TimedOut)?
}

/// Entry point of the extraction child process: reads the file from stdin and writes its text (or, for `pdf-pages`, the cut PDF) to stdout.
#[must_use]
pub fn child_main(kind: Option<&str>, pages: Option<&str>) -> i32 {
	limit_memory();
	let mut input = Vec::new();
	if std::io::stdin().take(MAX_UPLOAD_BYTES as u64 + 1).read_to_end(&mut input).is_err() || input.len() > MAX_UPLOAD_BYTES {
		return 1;
	}
	let output = match kind {
		Some(PDF_PAGES_ARG) => pages.and_then(|pages| subset(&input, pages)),
		_ => match kind.and_then(DocumentKind::from_arg) {
			Some(kind) => parse(kind, &input).map(String::into_bytes),
			None => return 2,
		},
	};
	let Some(output) = output else {
		return 1;
	};
	match std::io::stdout().lock().write_all(&output) {
		Ok(()) => 0,
		Err(_) => 1,
	}
}

fn subset(input: &[u8], pages: &str) -> Option<Vec<u8>> {
	let pages: Vec<u32> = pages.split(',').map(|page| page.parse().ok()).collect::<Option<_>>()?;
	cut_pdf(input, &pages)
}

/// A PDF with only the 1-based `pages` of `input`, in the current process; only the child process calls this.
#[must_use]
pub fn cut_pdf(input: &[u8], pages: &[u32]) -> Option<Vec<u8>> {
	let pages: Vec<usize> = pages.iter().map(|page| usize::try_from(*page).ok()?.checked_sub(1)).collect::<Option<_>>()?;
	let mut editor = pdf_oxide::editor::DocumentEditor::from_bytes(input.to_vec()).ok()?;
	editor.extract_pages_to_bytes(&pages).ok()
}

/// Parses a file in the current process; only the child process calls this for HTML and PDF.
///
/// A file whose parsed text is only whitespace yields an empty string, and NUL characters, which Postgres cannot store, are left out.
#[must_use]
pub fn parse(kind: DocumentKind, input: &[u8]) -> Option<String> {
	match kind {
		DocumentKind::Text => decode_text(input).ok(),
		DocumentKind::Html => html2text::from_read(input, HTML_WIDTH).ok().map(|text| text.replace('\0', "")),
		DocumentKind::Pdf => pdf_text(input),
	}
}

fn pdf_text(input: &[u8]) -> Option<String> {
	let doc = pdf_oxide::PdfDocument::from_bytes(input.to_vec()).ok()?;
	let pages: Vec<Option<String>> = (0..doc.page_count().ok()?).map(|page| doc.extract_text(page).ok().map(|text| text.replace('\0', ""))).collect();
	let marked: Vec<String> = pages
		.iter()
		.enumerate()
		.map(|(index, page)| match page {
			Some(page) => format!("<!-- page {} -->\n{}", index + 1, escape_markers(page.trim())),
			None => format!("<!-- page {} could not be read -->", index + 1),
		})
		.collect();
	Some(marked.join("\n\n"))
}

#[cfg(target_os = "linux")]
#[allow(unsafe_code)]
fn limit_memory() {
	let limit = libc::rlimit {
		rlim_cur: MEMORY_LIMIT_BYTES,
		rlim_max: MEMORY_LIMIT_BYTES,
	};
	unsafe {
		libc::setrlimit(libc::RLIMIT_AS, &raw const limit);
	}
}

#[cfg(not(target_os = "linux"))]
fn limit_memory() {}
