#[cfg(test)]
mod tests {
	use crate::types::conversation::{chain_hash, message_hash, message_texts, prefix_hashes};
	use omniference::types::{ContentPart, Message, Role};

	fn text(role: Role, content: &str) -> Message {
		Message {
			role,
			parts: vec![ContentPart::Text(content.to_string())],
			name: None,
			is_error: None,
		}
	}

	fn texts(values: &[&str]) -> Vec<String> {
		values.iter().map(ToString::to_string).collect()
	}

	#[test]
	fn every_role_has_text_with_tool_calls_and_results() {
		let call = Message {
			role: Role::Assistant,
			parts: vec![ContentPart::ToolCall {
				id: "1".to_string(),
				name: "read_file".to_string(),
				arguments: r#"{"path":".env"}"#.to_string(),
			}],
			name: None,
			is_error: None,
		};
		let messages = [
			text(Role::System, "sys"),
			text(Role::User, "old"),
			call,
			text(Role::Tool, "API_KEY=secret"),
			text(Role::Assistant, " "),
		];
		assert_eq!(
			message_texts(&messages),
			["System: sys", "User: old", r#"Assistant: read_file({"path":".env"})"#, "Tool: API_KEY=secret"]
		);
	}

	#[test]
	fn a_message_is_hashed_with_the_context_before_it() {
		let first = texts(&["User: a", "User: same"]);
		let second = texts(&["User: b", "User: same"]);
		assert_eq!(message_hash(&first, 1, 0), message_hash(&second, 1, 0));
		assert_ne!(message_hash(&first, 1, 1), message_hash(&second, 1, 1));
		assert_ne!(message_hash(&texts(&["ab", "c"]), 1, 1), message_hash(&texts(&["a", "bc"]), 1, 1));
	}

	#[test]
	fn a_run_of_one_message_has_its_hash_and_longer_runs_chain_in_order() {
		let hashes = [message_hash(&texts(&["a"]), 0, 0), message_hash(&texts(&["b"]), 0, 0)];
		let one = chain_hash(None, &hashes[0]);
		assert_eq!(one, hashes[0]);
		let two = chain_hash(Some(one), &hashes[1]);
		assert_ne!(two, hashes[1]);
		assert_ne!(two, chain_hash(Some(hashes[1]), &hashes[0]));
		assert_eq!(prefix_hashes(&hashes), [one, two]);
		assert!(prefix_hashes(&[]).is_empty());
	}
}
