//! RSS status feeds: Azure's feed of open widespread issues and the AWS Health Dashboard's feed of one service in
//! one region. Only the few tags these feeds use are read.

use super::StatusPage;
use crate::types::provider_status::{ProviderStatus, StatusIncident, StatusLevel};
use chrono::{DateTime, FixedOffset, Utc};
use std::cmp::Reverse;

struct Item {
	title: String,
	guid: Option<String>,
	link: Option<String>,
	categories: Vec<String>,
	published: Option<DateTime<FixedOffset>>,
}

/// The contents of every `name` element in `xml`; `None` when one is not closed, so a cut-off or broken feed never
/// reads as a healthy one.
fn elements<'a>(xml: &'a str, name: &str) -> Option<Vec<&'a str>> {
	let open = format!("<{name}");
	let close = format!("</{name}>");
	let mut found = Vec::new();
	let mut rest = xml;
	while let Some(start) = rest.find(&open) {
		let after = &rest[start + open.len()..];
		let end = after.find('>')?;
		rest = &after[end + 1..];
		if !after.starts_with(|c: char| c == '>' || c == '/' || c.is_whitespace()) {
			continue;
		}
		if after[..end].ends_with('/') {
			found.push("");
			continue;
		}
		let stop = rest.find(&close)?;
		let content = &rest[..stop];
		if opens(content, &open) {
			return None;
		}
		found.push(content);
		rest = &rest[stop + close.len()..];
	}
	Some(found)
}

/// Whether `xml` opens an element with the tag `open` (`<name`): these feeds never nest an element in one of its kind,
/// so one inside another means an earlier element was not closed.
fn opens(xml: &str, open: &str) -> bool {
	xml.match_indices(open).any(|(index, _)| xml[index + open.len()..].starts_with(|c: char| c == '>' || c == '/' || c.is_whitespace()))
}

fn entity(name: &str) -> Option<char> {
	match name {
		"amp" => Some('&'),
		"lt" => Some('<'),
		"gt" => Some('>'),
		"quot" => Some('"'),
		"apos" => Some('\''),
		_ => {
			let number = name.strip_prefix('#')?;
			let code = match number.strip_prefix(['x', 'X']) {
				Some(hex) => u32::from_str_radix(hex, 16).ok()?,
				None => number.parse().ok()?,
			};
			char::from_u32(code)
		}
	}
}

fn text(raw: &str) -> String {
	let raw = raw.trim();
	if let Some(inner) = raw.strip_prefix("<![CDATA[").and_then(|inner| inner.strip_suffix("]]>")) {
		return inner.trim().to_owned();
	}
	let mut decoded = String::with_capacity(raw.len());
	let mut rest = raw;
	while let Some(start) = rest.find('&') {
		decoded.push_str(&rest[..start]);
		rest = &rest[start..];
		match rest.find(';').and_then(|end| Some((entity(&rest[1..end])?, end))) {
			Some((character, end)) => {
				decoded.push(character);
				rest = &rest[end + 1..];
			}
			None => {
				decoded.push('&');
				rest = &rest[1..];
			}
		}
	}
	decoded.push_str(rest);
	decoded.trim().to_owned()
}

fn first(xml: &str, name: &str) -> Option<String> {
	elements(xml, name)?.first().map(|value| text(value)).filter(|value| !value.is_empty())
}

fn items(body: &str) -> Option<Vec<Item>> {
	let channel = *elements(body, "channel")?.first()?;
	elements(channel, "item")?
		.into_iter()
		.map(|item| {
			Some(Item {
				title: first(item, "title").unwrap_or_default(),
				guid: first(item, "guid"),
				link: first(item, "link"),
				categories: elements(item, "category")?.into_iter().map(text).collect(),
				published: first(item, "pubDate").and_then(|date| DateTime::parse_from_rfc2822(&date).ok()),
			})
		})
		.collect()
}

fn incident(item: &Item, name: &str, level: StatusLevel) -> StatusIncident {
	StatusIncident {
		external_id: item.guid.clone().unwrap_or_else(|| item.title.clone()),
		name: name.to_owned(),
		level,
		url: item.link.clone(),
	}
}

/// Reads the open Azure issues whose services (categories) concern the page; the feed carries no severity, so
/// each counts as degraded, and issues marked mitigated or resolved do not count.
#[must_use]
pub fn azure(body: &str, page: &StatusPage, now: DateTime<Utc>) -> Option<ProviderStatus> {
	let closed = |title: &str| {
		let state = title.split_once(" - ").map_or("", |(state, _)| state).trim();
		state.eq_ignore_ascii_case("mitigated") || state.eq_ignore_ascii_case("resolved")
	};
	let incidents = items(body)?
		.iter()
		.filter(|item| item.categories.iter().any(|category| page.matches(category)) && !closed(&item.title))
		.map(|item| incident(item, &item.title, StatusLevel::Degraded))
		.collect();
	Some(page.status(StatusLevel::Operational, incidents, now))
}

fn aws_update(title: &str) -> (&str, &str) {
	title.split_once(": ").map_or(("", title), |(state, name)| (state.trim(), name.trim()))
}

fn aws_resolved(title: &str) -> bool {
	aws_update(title).0.eq_ignore_ascii_case("service is operating normally") || title.to_ascii_uppercase().contains("[RESOLVED]")
}

fn aws_level(state: &str) -> StatusLevel {
	match state.to_ascii_lowercase().as_str() {
		"service disruption" => StatusLevel::MajorOutage,
		"service impact" => StatusLevel::PartialOutage,
		_ => StatusLevel::Degraded,
	}
}

/// Reads an AWS service feed, where every update of an event is an item of its own. The updates since the newest
/// resolved one form the open event: named and rated by the latest, identified by the guid of the first, so its
/// notice stays the same while updates arrive.
#[must_use]
pub fn aws(body: &str, page: &StatusPage, now: DateTime<Utc>) -> Option<ProviderStatus> {
	let mut items = items(body)?;
	items.sort_by_key(|item| Reverse(item.published));
	let open: Vec<&Item> = items.iter().take_while(|item| !aws_resolved(&item.title)).collect();
	let incidents = open
		.first()
		.zip(open.last())
		.map(|(latest, first)| {
			let (state, name) = aws_update(&latest.title);
			let mut incident = incident(first, name, aws_level(state));
			incident.url = latest.link.clone();
			incident
		})
		.into_iter()
		.collect();
	Some(page.status(StatusLevel::Operational, incidents, now))
}
