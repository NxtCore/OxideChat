#[cfg(test)]
mod tests {
	use crate::types::permissions::ALL;
	use crate::types::models::{ModelListAdmin, ModelListPublic, ModelPricing, PriceSheet, PriceSummary, ProviderTab};
	use crate::types::catalog::ModelProviderOptions;
	use crate::types::oauth::{OAuthPresetResponse, OAuthProviderResponse, PublicOAuthProvider, SaveOAuthProviderRequest};
	use crate::types::providers::{ProviderBillingOverviewResponse, ProviderResponse, TestProviderResponse, UpdateProviderBillingRequest};
	use crate::types::teams::TeamRole;
	use crate::types::user::{SessionResponse, UserListResponse};
	use crate::types::*;
	use std::error::Error;
	use std::fmt::Write;
	use std::fs;
	use ts_rs::{Config, Dummy, TS};

	const OUT_DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/frontend/types/generated");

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
			crate::types::exchange_rates::ExchangeRate,
			ChatSampling, FileResponse,
			SessionResponse,
			TestProviderResponse,
			TranslationsResponse,
			AnalyticsDayModelRow,
			BaseResponse,
			OAuthProviderResponse,
			OAuthPresetResponse,
			SaveOAuthProviderRequest,
			PublicOAuthProvider,
			GlobalConfigResponse,
			ModelProviderOptions,
			ProviderResponse,
			AnalyticsRow,
			ApiKeyAnalyticsRow,
			AssignmentKind,
			AssignmentRef,
			AssignmentRole,
			AssignmentTarget,
			AssignmentsResponse,
			ReplaceAssignmentsRequest,
			BudgetResetEventResponse,
			BudgetResetRequest,
			BudgetResponse,
			BudgetTeamSummaryResponse,
			ChatResponse,
			CreateBudgetRequest,
			CreateChatRequest,
			CreateGatewayKeyRequest,
			CreateMcpServerRequest,
			CreateWorkspaceRequest,
			DeleteWorkspaceParams,
			EffectiveBudgetResponse,
			GatewayAdminKeyDetailResponse,
			GatewayAdminTeamResponse,
			GatewayAuditEntryResponse,
			GatewayEventResponse,
			GatewayKeyBudgetResponse,
			GatewayKeyRotationResponse,
			GatewayKeyRuleResponse,
			GatewayManagedTeamResponse,
			GatewayModelResponse,
			GatewayTeamKeysResponse,
			GatewayTeamResponse,
			McpDiscoveryResponse,
			McpServerResponse,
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
			SetGatewayKeyBudgetRequest,
			TeamBudgetOverviewResponse,
			TeamDetailedResponse,
			TeamResponse,
			ToolResponse,
			UpdateChatRequest,
			UpdateMcpServerRequest,
			UpdatePreferencesRequest,
			UpdateProviderBillingRequest,
			UpdateWorkspaceRequest,
			UpstreamProviderResponse,
			UpstreamGatewayResponse,
			UpstreamSyncResponse,
			UserBudgetOverviewResponse,
			UserBudgetStatus,
			TeamRole,
			RoleResponse,
			PermissionResponse,
			SaveRoleRequest,
			UserListResponse,
			UserOverviewResponse,
			UserResponse,
			WorkspaceDeleteAction,
			WorkspaceResponse,
		);

		export_rag(&cfg)
	}

	fn export_rag(cfg: &Config) -> Result<(), Box<dyn Error>> {
		use crate::types::rag::{
			AccessLabelsResponse, ChunkingSettings, ConnectionTestResponse, DocumentStatus, InspectRequest, InspectResponse, KnowledgeBaseResponse, KnowledgeScope,
			KnowledgeScopeTeam, KnowledgeScopesResponse, KnowledgeSearchRequest, KnowledgeSearchResponse, ModelAccessResponse, ModelTargets, RagDocumentResponse, RagDocumentTextResponse,
			RagSetupResponse, ReindexEstimateRequest, ReindexEstimateResponse, ReindexProgress, SaveConnectionRequest, SaveKnowledgeBaseRequest, UpdateRagSetupRequest,
			UploadQuotaSettings,
		};
		RagSetupResponse::export_all(cfg)?;
		SaveConnectionRequest::export_all(cfg)?;
		UpdateRagSetupRequest::export_all(cfg)?;
		ChunkingSettings::export_all(cfg)?;
		UploadQuotaSettings::export_all(cfg)?;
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

	fn write_permissions() -> Result<(), Box<dyn Error>> {
		let mut permissions = String::new();
		for (name, value) in ALL {
			writeln!(permissions, "export const {name} = '{value}';")?;
		}
		fs::write(format!("{OUT_DIR}/permissions.ts"), permissions)?;
		Ok(())
	}
}
