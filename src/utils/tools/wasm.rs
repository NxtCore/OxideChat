//! WASM tool executor using Extism.

use super::http::MAX_TOOL_RESPONSE_BYTES;
use async_trait::async_trait;
use extism::{Manifest, PluginBuilder, Wasm};
use serde_json::Value;

use super::executor::{ToolContext, ToolError, ToolExecutor};

const INITIALIZATION_FUEL: u64 = 100_000_000;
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

	pub(crate) fn parse_output(output: &[u8]) -> Result<Value, ToolError> {
		if output.len() > MAX_TOOL_RESPONSE_BYTES {
			return Err(ToolError::ExecutionFailed(format!("WASM output exceeds {MAX_TOOL_RESPONSE_BYTES} bytes")));
		}
		serde_json::from_slice(output).map_err(|e| ToolError::ExecutionFailed(format!("Failed to parse WASM output: {e}")))
	}
}

#[async_trait]
impl ToolExecutor for WasmExecutor {
	async fn execute(&self, input: Value, ctx: &ToolContext) -> Result<Value, ToolError> {
		let input_bytes = serde_json::to_vec(&input).map_err(|e| ToolError::InvalidInput(format!("Failed to serialize input: {e}")))?;
		let manifest = self.manifest.clone().with_timeout(ctx.effective_timeout());
		let entrypoint = self.entrypoint.clone();

		tokio::task::spawn_blocking(move || {
			let mut plugin = PluginBuilder::new(&manifest)
				.with_fuel_limit(u64::MAX)
				.with_initialization_fuel_limit(INITIALIZATION_FUEL)
				.build()
				.map_err(|e| ToolError::WasmError(format!("Failed to load WASM plugin: {}", e.root_cause())))?;

			let output = plugin
				.call::<&[u8], &[u8]>(&entrypoint, &input_bytes)
				.map_err(|e| ToolError::ExecutionFailed(format!("WASM execution failed: {e}")))?;

			Self::parse_output(output)
		})
		.await
		.map_err(|e| ToolError::ExecutionFailed(format!("WASM execution task failed: {e}")))?
	}
}
