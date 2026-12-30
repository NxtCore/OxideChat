use nsh_core::prelude::*;

mod files;
mod saved_session;
mod storage;
mod transport;
mod updates;

#[native_module("oxide-host")]
fn native(registry: &mut Registry) {
	registry
		.module::<updates::Updates>()
		.module::<transport::Transport>()
		.module::<storage::ScopedStorage>();
}
