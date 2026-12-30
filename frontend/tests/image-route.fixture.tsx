import {mount, signal, Text, View} from 'nsh';
import {usePage} from '../lib/browser';
import {openPage} from '../lib/page';
import {NuxtPage, useNuxtApp, useRouter, useRoute} from '../lib/nuxt';
import {createStores} from '../lib/pinia';
import {useMainStore} from '../stores';

usePage(await openPage());
createStores();
useMainStore().base = {images: {available: true}, language: 'en'};
const loads = signal(0);
const route = useRoute();
const router = useRouter();
useNuxtApp().$customFetch = async path => {
	if (path === '/api/v1/image-models') return [];
	if (!path.startsWith('/api/v1/image-versions/')) throw new Error(path);
	loads.update(n => n + 1);
	return ['one', 'two'].map(id => ({
		run: {id, prompt: id, created_at: '2026-01-01T00:00:00Z', cost: null, status: 'completed', action: 'change'},
		result: {id, kind: 'image', url: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', layers: [], width: id === 'one' ? 10 : 20, height: 10},
	}));
};
await router.replace('/images/one');
mount(() => (
	<View>
		<Text testID="switch" onPress={() => void router.replace('/images/two')}>Switch</Text>
		<Text testID="path">{route.path}</Text>
		<Text testID="loads">{loads()}</Text>
		<NuxtPage />
	</View>
));
