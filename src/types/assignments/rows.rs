use uuid::Uuid;

pub(super) struct OptionRow {
	pub kind: Option<String>,
	pub id: Option<Uuid>,
	pub label: Option<String>,
	pub total: i64,
}
