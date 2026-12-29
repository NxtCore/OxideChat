import {useRoute, useRouter} from '../lib/nuxt';
import {onMounted} from '../lib/vue';
import {useMainStore} from '../stores';
import {usePreferencesStore} from '../stores/preferencesStore';
import {useMcpConnectionStore} from '../stores/mcpConnectionStore';

/** Reports the MCP sign-in the server sent the user back from (`mcp_connected` or `mcp_error`), reopens the MCP dialog and clears the query. */
export function useMcpSignInResult() {
	const route = useRoute();
	const router = useRouter();
	onMounted(() => {
		const {mcp_connected: connected, mcp_error: error, ...rest} = route.query;
		if (!connected && !error) return;
		const store = useMainStore();
		if (connected) store.toast(store.getTranslation('mcp.accounts.connected'), {type: 'success'});
		else store.toast(store.getTranslation(`mcp.error.${String(error)}`), {type: 'error'});
		useMcpConnectionStore().stale = true;
		usePreferencesStore().invalidateTools();
		usePreferencesStore().mcpManagerOpen = true;
		router.replace({query: rest});
	});
}
