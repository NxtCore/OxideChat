#[cfg(test)]
mod tests {
	use crate::types::permissions::ALL;
	use crate::types::models::{ModelListAdmin, ModelListPublic, ModelPricing, PriceSheet, PriceSummary, ProviderTab};
	use crate::types::catalog::ModelProviderOptions;
	use crate::types::config_file::{ConfigFileCheckResponse, ConfigFileExport, ConfigFileResponse, ConfigFileStatus, KnowledgePart, ModelField};
	use crate::types::oauth::{OAuthPresetResponse, OAuthProviderResponse, PublicOAuthProvider, SaveOAuthProviderRequest};
	use crate::types::providers::{ProviderBillingOverviewResponse, ProviderResponse, TestProviderResponse, UpdateProviderBillingRequest};
	use crate::types::teams::TeamRole;
	use crate::types::user::{AuthResponse, SessionResponse, UserListResponse};
	use crate::types::{CreateScimTokenRequest, CreatedScimTokenResponse, ScimTokensResponse};
	use crate::types::*;
	use std::error::Error;
	use std::fmt::Write;
	use std::fs;
	use ts_rs::{Config, Dummy, TS};

	const OUT_DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/legacy/types/generated");

	#[test]
	fn generate_frontend_types() -> Result<(), Box<dyn Error>> {
		if fs::metadata(OUT_DIR).is_ok() {
			fs::remove_dir_all(OUT_DIR)?;
		}
		let cfg = Config::new().with_large_int("number").with_out_dir(OUT_DIR);

		macro_rules! export {
			($($ty:ty),* $(,)?) => { $(<$ty as TS>::export_all(&cfg)?;)* };
		}
		export!(
			crate::types::exchange_rates::ExchangeRate, crate::types::notices::Notice, crate::types::notices::AdminNotice, crate::types::notices::ManualNoticeInput, crate::types::notices::NoticeProvider,
			ChatSampling, FileResponse, SubagentSummary, ParentChat, UpdateSubagentModelRequest, ShareVisibility, SharedMessageSnapshot, ChatShareSnapshot, CreateChatShareRequest, UpdateChatShareRequest, ChatShareResponse, SharedChatResponse,
			SessionResponse, AuthResponse,
			TestProviderResponse,
			TranslationsResponse,
			AnalyticsDayModelRow,
			BaseResponse,
			OAuthProviderResponse,
			OAuthPresetResponse,
			SaveOAuthProviderRequest,
			PublicOAuthProvider,
			GlobalConfigResponse,
			ConfigFileResponse, ConfigFileStatus, ConfigFileCheckResponse, ConfigFileExport,
			KnowledgePart,
			ModelProviderOptions,
			ProviderResponse,
			AnalyticsRow,
			ApiKeyAnalyticsRow,
			AssignmentKind,
			AssignmentRef, FlowGraph, GuardEvent, GuardRule, GuardRuleInput, GuardRuleListItem, GuardRuleResponse, GuardSettings, GuardTestRequest, GuardTestResponse,
			AssignmentRole,
			AssignmentTarget, AssignmentContext, AssignmentOptionsPage,
			AssignmentsResponse,
			ReplaceAssignmentsRequest,
			BudgetResetEventResponse,
			BudgetResetRequest,
			BudgetResponse,
			BudgetTeamSummaryResponse,
			ChatResponse,
			CreateBudgetRequest,
			CreateChatRequest,
			CreateWorkspaceRequest,
			DeleteWorkspaceParams,
			DeletedChatsResponse,
			EffectiveBudgetResponse,
			ManagedBudgetResponse,
			ModelField,
			ModelListAdmin,
			ModelPricing,
			PriceSheet,
			PriceSummary,
			ModelListPublic,
			Page<Dummy>,
			PreferencesResponse,
			PresetResponse,
			PresetSlugAvailability,
			SavePresetRequest,
			PresetScopesResponse,
			AdminPresetResponse,
			AdminUpdatePresetRequest,
			ArenaRoundResponse, ArenaPickRequest, ArenaResultRow,
			ProviderBillingOverviewResponse,
			ProviderTab,
			RequestLogResponse,
			RequestLogSummary,
			SendMessageRequest,
			TeamBudgetOverviewResponse,
			TeamDetailedResponse,
			TeamResponse,
			ToolResponse,
			UpdateChatRequest, UpdateMessageUiStateRequest, UpdatePreferencesRequest, UpdateEasterEggs, EasterEggs, EasterEgg, ChatStyle,
			UpdateProviderBillingRequest, UpdateWorkspaceRequest, UpstreamProviderResponse, UpstreamGatewayResponse, UpstreamSyncResponse,
			UserBudgetOverviewResponse,
			UserBudgetStatus,
			TeamRole,
			ImageModelResponse, PictureFormat, ImageRunResponse, ImageVersionResponse, StartImageRunRequest,
			RoleResponse,
			PermissionResponse,
			SaveRoleRequest,
			UserListResponse,
			CreateScimTokenRequest,
			CreatedScimTokenResponse,
			ScimTokensResponse,
			UserOverviewResponse,
			UserResponse,
			WorkspaceDeleteAction,
			WorkspaceResponse,
		);

		export_chat_extras(&cfg)?;
		export_gateway(&cfg)?;
		export_mcp(&cfg)?;
		export_rag(&cfg)
	}

	fn export_chat_extras(cfg: &Config) -> Result<(), Box<dyn Error>> {
		ChatSearchResultResponse::export_all(cfg)?;
		ImportChatsResponse::export_all(cfg)?;
		Ok(())
	}

	fn export_gateway(cfg: &Config) -> Result<(), Box<dyn Error>> {
		CreateGatewayKeyRequest::export_all(cfg)?;
		GatewayAdminKeyDetailResponse::export_all(cfg)?;
		GatewayAdminTeamResponse::export_all(cfg)?;
		GatewayAuditEntryResponse::export_all(cfg)?;
		GatewayEventResponse::export_all(cfg)?;
		GatewayKeyBudgetResponse::export_all(cfg)?;
		GatewayKeyRotationResponse::export_all(cfg)?;
		GatewayKeyRuleResponse::export_all(cfg)?;
		GatewayManagedTeamResponse::export_all(cfg)?;
		GatewayModelResponse::export_all(cfg)?;
		AdminGatewayModelResponse::export_all(cfg)?;
		SaveGatewayModelRequest::export_all(cfg)?;
		SetGatewayModelAliasRequest::export_all(cfg)?;
		SetGatewayModelEnabledRequest::export_all(cfg)?;
		ModelAliasResponse::export_all(cfg)?;
		GatewayAliasesResponse::export_all(cfg)?;
		GatewayTeamKeysResponse::export_all(cfg)?;
		GatewayTeamResponse::export_all(cfg)?;
		SetGatewayKeyBudgetRequest::export_all(cfg)?;
		Ok(())
	}

	fn export_mcp(cfg: &Config) -> Result<(), Box<dyn Error>> {
		CreateMcpServerRequest::export_all(cfg)?;
		McpDiscoveryResponse::export_all(cfg)?;
		McpServerResponse::export_all(cfg)?;
		McpConnectionResponse::export_all(cfg)?;
		McpConnectionsResponse::export_all(cfg)?;
		McpOAuthServerSummary::export_all(cfg)?;
		RenameMcpConnectionRequest::export_all(cfg)?;
		StartMcpConnectionRequest::export_all(cfg)?;
		StartMcpConnectionResponse::export_all(cfg)?;
		UpdateMcpServerRequest::export_all(cfg)?;
		Ok(())
	}

	fn export_rag(cfg: &Config) -> Result<(), Box<dyn Error>> {
		use crate::types::rag::{
			AccessLabelsResponse, ChunkingSettings, ConnectionTestResponse, DocumentStatus, InspectRequest, InspectResponse, KnowledgeBaseResponse, KnowledgeScope,
			KnowledgeScopeTeam, KnowledgeScopesResponse, KnowledgeSearchRequest, KnowledgeSearchResponse, ModelAccessResponse, ModelTargets, RagDocumentResponse, RagDocumentTextResponse,
			RagSetupResponse, ReindexEstimateRequest, ReindexEstimateResponse, ReindexProgress, SaveConnectionRequest, SaveKnowledgeBaseRequest, UpdateRagSetupRequest,
		};
		RagSetupResponse::export_all(cfg)?;
		SaveConnectionRequest::export_all(cfg)?;
		UpdateRagSetupRequest::export_all(cfg)?;
		ChunkingSettings::export_all(cfg)?;
		ReindexProgress::export_all(cfg)?;
		ReindexEstimateRequest::export_all(cfg)?;
		ReindexEstimateResponse::export_all(cfg)?;
		ConnectionTestResponse::export_all(cfg)?;
		KnowledgeBaseResponse::export_all(cfg)?;
		KnowledgeScope::export_all(cfg)?;
		KnowledgeScopeTeam::export_all(cfg)?;
		KnowledgeScopesResponse::export_all(cfg)?;
		SaveKnowledgeBaseRequest::export_all(cfg)?;
		DocumentStatus::export_all(cfg)?;
		RagDocumentResponse::export_all(cfg)?;
		RagDocumentTextResponse::export_all(cfg)?;
		InspectRequest::export_all(cfg)?;
		InspectResponse::export_all(cfg)?;
		KnowledgeSearchRequest::export_all(cfg)?;
		KnowledgeSearchResponse::export_all(cfg)?;
		ModelTargets::export_all(cfg)?;
		ModelAccessResponse::export_all(cfg)?;
		AccessLabelsResponse::export_all(cfg)?;
		write_permissions()
	}

	fn write_protocols() -> Result<(), Box<dyn Error>> {
		use crate::types::providers::{Protocol, ProviderKind};
		use omniference::types::Protocol as OmniProtocol;
		fn name(value: impl serde::Serialize) -> Result<String, Box<dyn Error>> {
			Ok(serde_json::to_value(value)?.as_str().ok_or("not a string")?.to_owned())
		}
		let list = |protocols: &[OmniProtocol]| -> Result<String, Box<dyn Error>> {
			Ok(protocols.iter().filter_map(|protocol| Protocol::from_omni(*protocol)).map(|protocol| Ok(format!("'{}'", name(protocol)?))).collect::<Result<Vec<_>, Box<dyn Error>>>()?.join(", "))
		};
		let mut out = String::from("import type {Protocol} from './Protocol';\n\n");
		writeln!(out, "export const MODEL_TYPES = [{}] as const;\n", omniference::types::MODEL_TYPES.map(|kind| format!("'{kind}'")).join(", "))?;
		writeln!(out, "export const CHAT_PROTOCOLS: Protocol[] = [{}];\n", list(&OmniProtocol::CHAT)?)?;
		writeln!(out, "export const DECISION_PROTOCOLS: Protocol[] = [{}];\n", list(&OmniProtocol::DECISIONS)?)?;
		writeln!(out, "/** The routes besides chat and decisions, each with one OpenAI-shaped wire format. */")?;
		writeln!(out, "export const MEDIA_PROTOCOLS: Protocol[] = [{}];\n", list(&OmniProtocol::MEDIA)?)?;
		writeln!(out, "/** The chat protocol each provider kind speaks itself; null for kinds with an API of their own. */")?;
		writeln!(out, "export const KIND_CHAT_PROTOCOL: Record<string, Protocol | null> = {{")?;
		for kind in ProviderKind::ALL {
			let own = kind.to_omni_kind().chat_protocol().and_then(Protocol::from_omni).map(name).transpose()?;
			writeln!(out, "\t{}: {},", name(kind)?, own.map_or_else(|| "null".to_owned(), |own| format!("'{own}'")))?;
		}
		writeln!(out, "}};\n\n/** The protocols each provider kind serves 1:1 without listing them. */")?;
		writeln!(out, "export const KIND_OWN_PROTOCOLS: Record<string, Protocol[]> = {{")?;
		for kind in ProviderKind::ALL {
			writeln!(out, "\t{}: [{}],", name(kind)?, list(crate::ai::catalog_provider("kind", kind).own_protocols())?)?;
		}
		writeln!(out, "}};\n\n/** The routes each provider kind serves through an API of its own instead of the OpenAI shape. */")?;
		writeln!(out, "export const KIND_OWN_API: Record<string, Protocol[]> = {{")?;
		for kind in ProviderKind::ALL {
			writeln!(out, "\t{}: [{}],", name(kind)?, list(kind.to_omni_kind().own_api())?)?;
		}
		writeln!(out, "}};\n\n/** The path Omniference appends to a provider's base URL for each protocol. */")?;
		writeln!(out, "export const UPSTREAM_PATHS: Record<Protocol, string> = {{")?;
		for protocol in OmniProtocol::ALL {
			let Some(known) = Protocol::from_omni(protocol) else { continue };
			writeln!(out, "\t{}: '{}',", name(known)?, protocol.path())?;
		}
		writeln!(out, "}};")?;
		fs::write(format!("{OUT_DIR}/protocols.ts"), out)?;
		write_vendors()
	}

	fn write_vendors() -> Result<(), Box<dyn Error>> {
		use crate::types::providers::ProviderKind;
		use omniference::catalog::{modelsdev, providers::builtin_profiles, snapshot::API_V2_JSON};
		let catalog: std::collections::BTreeMap<String, serde_json::Value> = serde_json::from_str(API_V2_JSON)?;
		let mut out = String::from("/** Vendors in Omniference's models.dev snapshot, with their number of models. */\nexport const CATALOG_VENDORS: Record<string, number> = {\n");
		for (slug, provider) in &catalog {
			let models = provider.get("models").and_then(serde_json::Value::as_object).map_or(0, serde_json::Map::len);
			writeln!(out, "\t'{slug}': {models},")?;
		}
		writeln!(out, "}};\n\n/** Omniference's vendor profiles, with the API hosts that pick each one when no vendor is set. */")?;
		writeln!(out, "export const VENDOR_PROFILES: Record<string, string[]> = {{")?;
		for profile in builtin_profiles()? {
			let hosts = profile.hosts.iter().flatten().map(|host| format!("'{host}'")).collect::<Vec<_>>().join(", ");
			writeln!(out, "\t'{}': [{hosts}],", profile.slug.as_deref().ok_or("profile without slug")?)?;
		}
		writeln!(out, "}};\n\n/** The vendor a provider kind gets when neither its vendor nor its host names one. */")?;
		writeln!(out, "export const KIND_VENDOR: Record<string, string | null> = {{")?;
		for kind in ProviderKind::ALL {
			let slug = modelsdev::provider_slug(&kind.to_omni_kind(), kind.catalog_slug().as_deref());
			let kind = serde_json::to_value(kind)?;
			writeln!(out, "\t{}: {},", kind.as_str().ok_or("not a string")?, slug.map_or_else(|| "null".to_owned(), |slug| format!("'{slug}'")))?;
		}
		writeln!(out, "}};\n\n/** The regions Omniference prices by; a provider without one is priced as global. */")?;
		let regions = omniference::catalog::PRICING_REGIONS.iter().map(|region| format!("'{region}'")).collect::<Vec<_>>().join(", ");
		writeln!(out, "export const PRICING_REGIONS = [{regions}] as const;")?;
		writeln!(out, "\n/** The vendors whose prices depend on where requests are processed, with the regions besides global that change them. */")?;
		writeln!(out, "export const REGIONAL_VENDORS: Record<string, (typeof PRICING_REGIONS)[number][]> = {{")?;
		for (vendor, regions) in crate::types::providers::regional_vendors() {
			let regions = regions.iter().map(|region| format!("'{region}'")).collect::<Vec<_>>().join(", ");
			writeln!(out, "\t'{vendor}': [{regions}],")?;
		}
		writeln!(out, "}};")?;
		fs::write(format!("{OUT_DIR}/vendors.ts"), out)?;
		Ok(())
	}

	fn write_permissions() -> Result<(), Box<dyn Error>> {
		let mut permissions = String::new();
		for (name, value) in ALL {
			writeln!(permissions, "export const {name} = '{value}';")?;
		}
		fs::write(format!("{OUT_DIR}/permissions.ts"), permissions)?;
		write_protocols()
	}
}
