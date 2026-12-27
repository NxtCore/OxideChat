import {useMainStore} from '../stores';

/** The OAuth part of an MCP server form; the secret is "***" while a stored one is kept. */
export type McpOAuthForm = {enabled: boolean; clientId: string; clientSecret: string; scopes: string};

export function oauthFormFrom(config: Record<string, any> | null | undefined): McpOAuthForm {
	const oauth = config?.oauth;
	return {
		enabled: Boolean(oauth && typeof oauth === 'object'),
		clientId: oauth?.client_id ?? '',
		clientSecret: config?.oauth_secrets?.client_secret ?? '',
		scopes: oauth?.scopes ?? '',
	};
}

/** `config` with the form's OAuth settings, or without any when OAuth is off. */
export function withOAuth(config: Record<string, any>, form: McpOAuthForm): Record<string, any> {
	if (!form.enabled) return config;
	const oauth: Record<string, string> = {};
	if (form.clientId.trim()) oauth.client_id = form.clientId.trim();
	if (form.scopes.trim()) oauth.scopes = form.scopes.trim();
	const result: Record<string, any> = {...config, oauth};
	if (form.clientId.trim() && form.clientSecret) result.oauth_secrets = {client_secret: form.clientSecret};
	return result;
}

/** The translated reason of a refused MCP sign-in, or `fallback`. */
export function mcpErrorMessage(error: any, fallback: string): string {
	const store = useMainStore();
	const reason = error?.data?.errors?.[0]?.details?.reason ?? error?.data?.details?.reason;
	return reason ? store.getTranslation(`mcp.error.${reason}`) : store.getTranslation(fallback);
}
