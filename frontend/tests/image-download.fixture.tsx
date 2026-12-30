import {mount, View} from 'nsh';
import {usePage} from '../lib/browser';
import {openPage} from '../lib/page';
import {NuxtPage, useNuxtApp, useRouter} from '../lib/nuxt';
import {createStores} from '../lib/pinia';
import {ShadToaster} from '../lib/toast';
import {useMainStore} from '../stores';

usePage(await openPage());
const host: any = globalThis;
const load = host.fetch;
host.fetch = async (input: any, init: any) =>
	String(input).endsWith('/api/v1/files/one') ? new Response(new Uint8Array([1, 2, 3]), {headers: {'content-type': 'image/webp'}}) : load(input, init);
createStores();
useMainStore().base = {images: {available: true}, language: 'en'} as any;
useNuxtApp().$customFetch = async (path: string) => {
	if (path === '/api/v1/image-models') return [];
	if (!path.startsWith('/api/v1/image-versions/')) throw new Error(path);
	return [
		{
			run: {id: 'one', prompt: 'orange cat', created_at: '2026-01-01T00:00:00Z', cost: null, status: 'completed', action: 'generate'},
			result: {id: 'one', kind: 'image', url: '/api/v1/files/one', layers: [], width: 1024, height: 1024},
		},
	] as any;
};
await useRouter().replace('/images/one');
mount(() => (
	<View>
		<NuxtPage />
		<ShadToaster />
	</View>
));
