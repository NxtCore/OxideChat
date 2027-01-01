mod assignments;
mod config_file;
mod manual;
mod patch;
mod repository;
mod requests;
mod responses;
mod rows;

pub use config_file::StoredNotice;
pub use requests::*;
pub use responses::*;

impl crate::types::BaseType for Notice {}
