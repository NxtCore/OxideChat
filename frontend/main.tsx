import './node_modules/@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2';
import {mount, Scroll, View} from 'nsh';
import App from './app';
import {startHead, startRouter} from './lib/nuxt';
import {createStores} from './lib/pinia';
import fetchPlugin from './plugins/fetch';
import themePlugin from './plugins/theme.client';
import {barsPadding} from './lib/screen';
import {startTheme} from './lib/theme-bridge';
import {native, usePage} from './lib/browser';
import {connection, followServer, verifyActive} from './lib/shell';
import {shellText} from './lib/shell-text';
import {cx} from './lib/utils';
import {toast} from './lib/toast';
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

if (native) {
	const verification = verifyActive();
	const connected = connection();
	if (connected?.sha256) {
		followServer(
			connected,
			accept => {
				const notice = toast.info(shellText('updated'), {duration: Infinity, action: {label: shellText('reload'), onClick: accept}});
				return () => toast.dismiss(notice);
			},
			error => toast.error(shellText(error.reason)),
			verification === 'failed'
		);
	}
	usePage(await (await import('./lib/page')).openPage());
}

createStores();
fetchPlugin();
themePlugin();
startTheme();
startHead();
startRouter();

mount(() => (
	<View class='size-full bg-background' style={barsPadding()}>
		<Scroll keyboardShouldPersistTaps='handled' class='min-h-0 w-full flex-1' contentClass={cx('min-h-full text-base text-foreground tracking-normal')}>
			<App />
		</Scroll>
	</View>
));
