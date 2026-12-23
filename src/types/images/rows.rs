use uuid::Uuid;

pub(super) struct IdImageRow {
	pub id: Uuid,
	pub data: Option<Vec<u8>>,
	pub file_path: Option<String>,
	pub mime_type: String,
}
