use super::ConfigFile;
use super::document::Document;
use super::problem::{FieldPath, Finding, Problem, Segment, closest};
use jsonschema::error::{TypeKind, ValidationErrorKind};
use jsonschema::paths::LocationSegment;
use jsonschema::{JsonType, ValidationError, Validator};
use schemars::Schema;
use schemars::generate::SchemaSettings;
use schemars::transform::RecursiveTransform;
use serde_json::Value;

const MISSING_FIELD: &str = "missing_field";

/// The JSON Schema of the configuration file, which editors use for completion and checks.
#[must_use]
pub fn json_schema() -> Value {
	SchemaSettings::draft2020_12()
		.with_transform(RecursiveTransform(remove_null_default))
		.into_generator()
		.into_root_schema_for::<ConfigFile>()
		.into()
}

/// Drops the `null` defaults of fields that may be left out: editors would offer them, but most fields refuse `null`.
fn remove_null_default(schema: &mut Schema) {
	if schema.get("default").is_some_and(Value::is_null) {
		schema.remove("default");
	}
}

/// Every place where `document` does not have the shape of a configuration file. The values there are taken out, so the
/// rest can be read and checked further.
pub fn check_shape(document: &mut Document) -> Vec<Problem> {
	let schema = json_schema();
	let validator = match jsonschema::validator_for(&schema) {
		Ok(validator) => validator,
		Err(error) => {
			let finding = Finding::error(
				"internal",
				format!("The schema of this version is broken: {error}."),
				"Report this as a bug in OxideChat.",
			);
			return vec![finding.at(FieldPath::default(), document.position(&FieldPath::default()))];
		}
	};
	let mut problems = Vec::new();
	let mut unusable = Vec::new();
	for error in validator.iter_errors(&document.value) {
		let path = instance_path(&error);
		for (path, finding) in findings(&error, &schema, path) {
			if finding.code != MISSING_FIELD {
				unusable.push(path.clone());
			}
			let position = document.position(&path);
			problems.push(finding.at(path, position));
		}
	}
	document.remove(unusable);
	remove_incomplete(document, &validator);
	problems
}

/// Takes out what cannot be read because a required field is missing or was taken out before, until all can be read.
fn remove_incomplete(document: &mut Document, validator: &Validator) {
	loop {
		let incomplete: Vec<FieldPath> = validator
			.iter_errors(&document.value)
			.filter_map(|error| match error.kind() {
				ValidationErrorKind::Required { property } => {
					let path = instance_path(&error);
					(!is_optional_when_read(&path.join(property.as_str().unwrap_or_default()))).then_some(path)
				}
				_ => None,
			})
			.collect();
		if incomplete.is_empty() {
			return;
		}
		document.remove(incomplete);
	}
}

/// Whether the type behind the schema can be read without this required field, so its neighbours are still checked:
/// the fields of the file itself and those of a provider, sign-in provider, role, budget, MCP server, guardrail, notice or HTTP tool.
fn is_optional_when_read(path: &FieldPath) -> bool {
	match path.0.as_slice() {
		[Segment::Key(_)] => true,
		[Segment::Key(section), Segment::Key(_), Segment::Key(_)] => {
			matches!(section.as_str(), "providers" | "sign_in" | "roles" | "budgets" | "mcp_servers" | "guardrails" | "notices")
		}
		[Segment::Key(tools), Segment::Key(http), Segment::Key(_), Segment::Key(_)] => tools == "tools" && http == "http",
		_ => false,
	}
}

fn instance_path(error: &ValidationError<'_>) -> FieldPath {
	let segments = error.instance_path().iter().map(|segment| match segment {
		LocationSegment::Property(key) => Segment::Key(key.into_owned()),
		LocationSegment::Index(index) => Segment::Index(index),
	});
	FieldPath(segments.collect())
}

fn findings(error: &ValidationError<'_>, schema: &Value, path: FieldPath) -> Vec<(FieldPath, Finding)> {
	let instance: &Value = error.instance();
	let finding = match error.kind() {
		ValidationErrorKind::AdditionalProperties { unexpected } | ValidationErrorKind::UnevaluatedProperties { unexpected } => {
			let known = known_fields(error, schema);
			return unexpected.iter().map(|field| (path.join(field.as_str()), unknown_field(field, &known))).collect();
		}
		ValidationErrorKind::Required { property } => {
			let field = property.as_str().unwrap_or_default();
			let finding = Finding::error(MISSING_FIELD, format!("The field `{field}` is missing."), format!("Add `{field}`."));
			return vec![(path.join(field), finding)];
		}
		_ if instance.is_null() => Finding::error("no_value", "The field has no value.", "Give it a value or remove the line."),
		ValidationErrorKind::Type { kind } => wrong_type(kind, instance),
		ValidationErrorKind::AnyOf { .. } => Finding::error(
			"wrong_type",
			format!("Expected text or a reference, found {}.", type_name(instance)),
			"Write text in quotes, `{ env: NAME }` for an environment variable or `{ file: /path }` for a file.",
		),
		ValidationErrorKind::Enum { options } => not_allowed(instance, options),
		ValidationErrorKind::Minimum { limit } => Finding::error("out_of_range", format!("The value is less than {limit}."), format!("Use {limit} or more.")),
		ValidationErrorKind::Maximum { limit } if path == FieldPath::default().join("version") => Finding::error(
			"unknown_version",
			format!("This release of OxideChat only reads files up to version {limit}."),
			format!("Use `version: {limit}`, or a release that reads newer files."),
		),
		ValidationErrorKind::Maximum { limit } => Finding::error("out_of_range", format!("The value is greater than {limit}."), format!("Use {limit} or less.")),
		ValidationErrorKind::MinLength { .. } => Finding::error("too_short", "The text is empty.", "Enter a value or remove it."),
		ValidationErrorKind::MaxLength { limit } => Finding::error("too_long", format!("The text is longer than {limit} characters."), "Shorten it."),
		ValidationErrorKind::MinItems { limit } => Finding::error(
			"too_few_items",
			format!("The list needs at least {limit} entries."),
			"Add entries or remove the list.",
		),
		ValidationErrorKind::MaxItems { limit } => Finding::error("too_many_items", format!("The list has more than {limit} entries."), "Remove some entries."),
		_ => Finding::error(
			"invalid_value",
			"The value does not have the expected form.",
			"Compare it with the documentation of this setting.",
		),
	};
	vec![(path, finding)]
}

/// The fields that are allowed next to an unknown one, read from the schema that refused it.
fn known_fields<'a>(error: &ValidationError<'_>, schema: &'a Value) -> Vec<&'a str> {
	let pointer = error.schema_path().as_str();
	let parent = pointer.rsplit_once('/').map_or("", |(parent, _)| parent);
	let properties = schema.pointer(parent).and_then(|schema| schema.get("properties")).and_then(Value::as_object);
	properties.map(|properties| properties.keys().map(String::as_str).collect()).unwrap_or_default()
}

fn unknown_field(field: &str, known: &[&str]) -> Finding {
	let fix = closest(field, known.iter().copied()).map_or_else(
		|| {
			if known.is_empty() {
				"Remove it.".to_owned()
			} else {
				format!("Remove it or use one of: {}.", known.join(", "))
			}
		},
		|suggestion| format!("Did you mean `{suggestion}`?"),
	);
	Finding::error("unknown_field", format!("The field `{field}` does not exist here."), fix)
}

fn wrong_type(kind: &TypeKind, found: &Value) -> Finding {
	let expected: Vec<JsonType> = match kind {
		TypeKind::Single(expected) => vec![*expected],
		TypeKind::Multiple(expected) => expected.iter().collect(),
	};
	let names: Vec<&str> = expected.iter().map(|expected| expected_name(*expected)).collect();
	let fix = if expected.contains(&JsonType::String) && matches!(found, Value::Number(_) | Value::Bool(_)) {
		"Put the value in quotes.".to_owned()
	} else if expected.contains(&JsonType::Boolean) {
		"Write `true` or `false` without quotes.".to_owned()
	} else if found.is_string() && (expected.contains(&JsonType::Integer) || expected.contains(&JsonType::Number)) {
		"Write the number without quotes and units.".to_owned()
	} else {
		format!("Replace it with {}.", names.join(" or "))
	};
	Finding::error("wrong_type", format!("Expected {}, found {}.", names.join(" or "), type_name(found)), fix)
}

const fn expected_name(expected: JsonType) -> &'static str {
	match expected {
		JsonType::Null => "null",
		JsonType::Boolean => "true or false",
		JsonType::Integer => "a whole number",
		JsonType::Number => "a number",
		JsonType::String => "text",
		JsonType::Array => "a list",
		JsonType::Object => "a group of fields",
	}
}

const fn type_name(value: &Value) -> &'static str {
	match value {
		Value::Null => "nothing",
		Value::Bool(_) => "true or false",
		Value::Number(_) => "a number",
		Value::String(_) => "text",
		Value::Array(_) => "a list",
		Value::Object(_) => "a group of fields",
	}
}

fn not_allowed(found: &Value, options: &Value) -> Finding {
	let options: Vec<&str> = options.as_array().into_iter().flatten().filter_map(Value::as_str).collect();
	let found = found.as_str().unwrap_or_default();
	let all = format!("Use one of: {}.", options.join(", "));
	let fix = closest(found, options.iter().copied()).map_or_else(|| all.clone(), |suggestion| format!("Did you mean `{suggestion}`? {all}"));
	Finding::error("not_allowed", format!("`{found}` is not an allowed value."), fix)
}
