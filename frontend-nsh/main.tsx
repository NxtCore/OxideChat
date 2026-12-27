import './node_modules/@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2';
import {mount, Scroll} from 'nsh';
import App from './app';
import {startHead, startRouter} from './lib/nuxt';
import {createStores} from './lib/pinia';
import fetchPlugin from './plugins/fetch';
import themePlugin from './plugins/theme.client';
import {startTheme} from './lib/theme-bridge';
import './stores/budgetStore';
import './stores/chatStore';
import './stores/developerStore';
import './stores/gatewayAdminStore';
import './stores/gatewayModelsStore';
import './stores/guardStore';
import './stores/icons';
import './stores/imageStore';
import './stores';
import './stores/knowledgeStore';
import './stores/mcpConnectionStore';
import './stores/modelStore';
import './stores/noticeStore';
import './stores/preferencesStore';
import './stores/presetStore';
import './stores/providerBillingStore';
import './stores/theme';
import './stores/workspaceStore';

createStores();
fetchPlugin();
themePlugin();
startTheme();
startHead();
startRouter();

mount(() => (
	<Scroll class='size-full bg-background' contentClass='min-h-full text-base text-foreground tracking-normal'>
		<App />
	</Scroll>
));
