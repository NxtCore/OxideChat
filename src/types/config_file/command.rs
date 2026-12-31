use super::problem::Severity;
use super::reference::References;
use super::{check, schema};

/// First argument that runs a configuration command instead of the server.
pub const SUBCOMMAND: &str = "config";

const USAGE: &str = "Usage:
  oxidechat config validate <file>   Check a configuration file and list every problem
  oxidechat config schema            Print the JSON Schema of the configuration file";

/// Runs `config validate` or `config schema`. Returns 0 when it succeeded, 1 when the file has errors and 2 when the
/// command cannot be carried out.
#[must_use]
pub fn command(args: &[String]) -> i32 {
	let args: Vec<&str> = args.iter().map(String::as_str).collect();
	match args.as_slice() {
		["validate", file] => validate(file),
		["schema"] => {
			println!("{:#}", schema::json_schema());
			0
		}
		_ => {
			eprintln!("{USAGE}");
			2
		}
	}
}

fn validate(file: &str) -> i32 {
	if dotenvy::dotenv().is_err_and(|error| !error.not_found()) {
		eprintln!("The .env file could not be read completely; variables from the first faulty line on count as not set.");
	}
	let text = match std::fs::read_to_string(file) {
		Ok(text) => text,
		Err(error) => {
			eprintln!("{file} could not be read: {error}");
			return 2;
		}
	};
	let problems = check(&text, &References::optional(&|name| std::env::var(name).ok()));
	for problem in &problems {
		eprintln!("{}", problem.describe(file));
	}
	let errors = problems.iter().filter(|problem| problem.severity == Severity::Error).count();
	let warnings = problems.len() - errors;
	if errors > 0 {
		eprintln!("{file} is not valid. Errors: {errors}, warnings: {warnings}.");
		return 1;
	}
	println!("{file} is valid. Warnings: {warnings}.");
	0
}
