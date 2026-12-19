//! Tool execution infrastructure.
//!
//! This module provides the executor abstraction and implementations for
//! different tool source types (WASM, MCP, HTTP, Builtin).

pub(crate) mod builtin;
mod executor;
pub mod http;
pub mod mcp;
pub mod mcp_oauth;
pub(crate) mod wasm;

pub use builtin::get_builtin_executor;
pub use executor::{ToolContext, ToolError, ToolExecutor};
pub use http::HttpExecutor;
pub use mcp::{McpClient, McpConnectionPool};
pub use wasm::WasmExecutor;
