use super::problem::{Problem, Severity};
use super::reference::References;
use serde::{Deserialize, Serialize};

/// Largest file that can be checked before the server uses it.
const MAX_CHECKED_BYTES: usize = 1024 * 1024;

/// A configuration file to check before the server uses it.
#[derive(Debug, Deserialize)]
pub struct CheckConfigFileRequest {
	pub content: String,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ConfigFileCheckResponse {
	pub problems: Vec<ConfigFileProblem>,
}

impl CheckConfigFileRequest {
	/// Lists what is wrong with the file. Of what it refers to, only whether variables are set is looked at. `None` when
	/// the file is too large.
	#[must_use]
	pub fn check(&self) -> Option<ConfigFileCheckResponse> {
		if self.content.len() > MAX_CHECKED_BYTES {
			return None;
		}
		let problems = super::check(&self.content, &References::names_only(&|name| std::env::var(name).ok()));
		Some(ConfigFileCheckResponse {
			problems: problems.into_iter().map(Into::into).collect(),
		})
	}
}

/// Something wrong with a configuration file, in the order of the file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ConfigFileProblem {
	pub severity: Severity,
	pub code: &'static str,
	/// Where the value is, such as `providers.openai.base_url`; empty for the whole file.
	pub path: String,
	pub line: usize,
	pub column: usize,
	pub message: String,
	pub fix: String,
}

impl From<Problem> for ConfigFileProblem {
	fn from(problem: Problem) -> Self {
		Self {
			severity: problem.severity,
			code: problem.code,
			path: problem.path.to_string(),
			line: problem.position.line,
			column: problem.position.column,
			message: problem.message,
			fix: problem.fix,
		}
	}
}
