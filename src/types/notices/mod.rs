mod assignments;
mod manual;
mod patch;
mod repository;
mod requests;
mod responses;
mod rows;

pub use requests::*;
pub use responses::*;

impl crate::types::BaseType for Notice {}
