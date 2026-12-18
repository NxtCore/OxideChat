//! WASM tool executor using Extism.

use async_trait::async_trait;
use extism::{Manifest, Plugin, Wasm};
use serde_json::Value;
use std::time::Duration;

use super::executor::{ToolContext, ToolError, ToolExecutor};

/// Default execution timeout for WASM tools when none or zero is provided.
const DEFAULT_WASM_TIMEOUT_MS: u64 = 30_000;
/// Upper bound on WASM tool execution timeout.
const MAX_WASM_TIMEOUT_MS: u64 = 300_000;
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

	fn effective_timeout(timeout_ms: Option<u64>) -> Duration {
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

#[cfg(test)]
mod tests {
	use super::*;
	use serde_json::json;
	use std::time::Instant;

	// Minimal WASM module exporting `memory` (1 page) and `spin() -> ()` executing `(loop (br 0))`.
	const SPIN_WASM: &[u8] = &[
		0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, // magic + version
		0x01, 0x04, 0x01, 0x60, 0x00, 0x00, // type section: () -> ()
		0x03, 0x02, 0x01, 0x00, // func section: func 0 -> type 0
		0x05, 0x03, 0x01, 0x00, 0x01, // memory section: min 1 page
		0x07, 0x11, 0x02, // export section: 2 exports
		0x06, b'm', b'e', b'm', b'o', b'r', b'y', 0x02, 0x00, // "memory" -> mem 0
		0x04, b's', b'p', b'i', b'n', 0x00, 0x00, // "spin" -> func 0
		0x0a, 0x09, 0x01, 0x07, 0x00, 0x03, 0x40, 0x0c, 0x00, 0x0b, 0x0b, // code: loop (br 0) end
	];

	// Minimal WASM module exporting `memory` (1 page) and `alloc() -> ()` calling `memory.grow(4096)`
	// (256 MiB > DEFAULT_MAX_MEMORY_PAGES) and trapping with `unreachable` when denied (-1).
	const ALLOC_WASM: &[u8] = &[
		0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, // magic + version
		0x01, 0x04, 0x01, 0x60, 0x00, 0x00, // type section: () -> ()
		0x03, 0x02, 0x01, 0x00, // func section: func 0 -> type 0
		0x05, 0x03, 0x01, 0x00, 0x01, // memory section: min 1 page
		0x07, 0x12, 0x02, // export section: 2 exports
		0x06, b'm', b'e', b'm', b'o', b'r', b'y', 0x02, 0x00, // "memory" -> mem 0
		0x05, b'a', b'l', b'l', b'o', b'c', 0x00, 0x00, // "alloc" -> func 0
		0x0a, 0x10, 0x01, 0x0e, 0x00, // code section: 1 body, 14 bytes, 0 locals
		0x41, 0x80, 0x20, // i32.const 4096
		0x40, 0x00, // memory.grow 0
		0x41, 0x7f, // i32.const -1
		0x46, // i32.eq
		0x04, 0x40, // if
		0x00, // unreachable
		0x0b, // end if
		0x0b, // end func
	];

	#[test]
	fn effective_timeout_bounds_none_zero_and_excessive_values() {
		assert_eq!(WasmExecutor::effective_timeout(None), Duration::from_millis(DEFAULT_WASM_TIMEOUT_MS));
		assert_eq!(WasmExecutor::effective_timeout(Some(0)), Duration::from_millis(DEFAULT_WASM_TIMEOUT_MS));
		assert_eq!(WasmExecutor::effective_timeout(Some(250)), Duration::from_millis(250));
		assert_eq!(WasmExecutor::effective_timeout(Some(u64::MAX)), Duration::from_millis(MAX_WASM_TIMEOUT_MS));
	}

	#[tokio::test]
	async fn wasm_executor_enforces_memory_cap() {
		let executor = WasmExecutor::new(ALLOC_WASM, "alloc".to_string()).unwrap();
		let err = executor.execute(json!({}), &ToolContext::default()).await.unwrap_err();
		assert!(err.to_string().contains("WASM execution failed"), "unexpected error: {err}");
	}

	#[tokio::test]
	async fn wasm_executor_enforces_timeout_on_infinite_loop() {
		let executor = WasmExecutor::new(SPIN_WASM, "spin".to_string()).unwrap();
		let ctx = ToolContext {
			timeout_ms: Some(150),
			..ToolContext::default()
		};
		let started = Instant::now();
		let err = executor.execute(json!({}), &ctx).await.unwrap_err();
		assert!(started.elapsed() < Duration::from_secs(5), "infinite loop did not time out promptly: {:?}", started.elapsed());
		assert!(err.to_string().contains("WASM execution failed"), "unexpected error: {err}");
	}
}
