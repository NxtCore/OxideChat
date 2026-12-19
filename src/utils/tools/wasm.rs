//! WASM tool executor using Extism.

use async_trait::async_trait;
use extism::{Manifest, Plugin, Wasm};
use serde_json::Value;
use std::time::Duration;

use super::executor::{ToolContext, ToolError, ToolExecutor};

/// Default execution timeout for WASM tools when none or zero is provided.
pub(crate) const DEFAULT_WASM_TIMEOUT_MS: u64 = 30_000;
/// Upper bound on WASM tool execution timeout.
pub(crate) const MAX_WASM_TIMEOUT_MS: u64 = 300_000;
/// Maximum linear memory pages (64 KiB each) a WASM plugin may allocate (512 pages = 32 MiB).
const DEFAULT_MAX_MEMORY_PAGES: u32 = 512;

/// Executor for WASM plugins using Extism
pub struct WasmExecutor {
	manifest: Manifest,
	entrypoint: String,
}

impl WasmExecutor {
	/// Create a new WASM executor from a WASM blob
	///
	/// # Arguments
	/// * `wasm_bytes` - The compiled WASM module bytes
	/// * `entrypoint` - The function name to call in the WASM module
	///
	/// # Errors
	/// Returns `ToolError::WasmError` if the plugin cannot be loaded when it runs
	pub fn new(wasm_bytes: &[u8], entrypoint: String) -> Result<Self, ToolError> {
		let wasm = Wasm::data(wasm_bytes.to_vec());
		let manifest = Manifest::new([wasm]).with_memory_max(DEFAULT_MAX_MEMORY_PAGES);

		Ok(Self { manifest, entrypoint })
	}

	pub(crate) fn effective_timeout(timeout_ms: Option<u64>) -> Duration {
		let ms = timeout_ms.filter(|&ms| ms > 0).unwrap_or(DEFAULT_WASM_TIMEOUT_MS).min(MAX_WASM_TIMEOUT_MS);
		Duration::from_millis(ms)
	}
}

#[async_trait]
impl ToolExecutor for WasmExecutor {
	async fn execute(&self, input: Value, ctx: &ToolContext) -> Result<Value, ToolError> {
		let input_bytes = serde_json::to_vec(&input).map_err(|e| ToolError::InvalidInput(format!("Failed to serialize input: {e}")))?;
		let manifest = self
			.manifest
			.clone()
			.with_memory_max(DEFAULT_MAX_MEMORY_PAGES)
			.with_timeout(Self::effective_timeout(ctx.timeout_ms));
		let entrypoint = self.entrypoint.clone();

		tokio::task::spawn_blocking(move || {
			let mut plugin = Plugin::new(&manifest, [], false).map_err(|e| ToolError::WasmError(format!("Failed to load WASM plugin: {e}")))?;

			let output = plugin
				.call::<&[u8], &[u8]>(&entrypoint, &input_bytes)
				.map_err(|e| ToolError::ExecutionFailed(format!("WASM execution failed: {e}")))?;

			serde_json::from_slice(output).map_err(|e| ToolError::ExecutionFailed(format!("Failed to parse WASM output: {e}")))
		})
		.await
		.map_err(|e| ToolError::ExecutionFailed(format!("WASM execution task failed: {e}")))?
	}
}
