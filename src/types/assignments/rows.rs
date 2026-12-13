use uuid::Uuid;

pub(super) struct OptionRow {
	pub kind: String,
	pub id: Uuid,
	pub label: String,
	pub total: i64,
}
