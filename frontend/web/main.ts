import './app.css';
import '../main';
import {useNuxtApp, useRouter} from '../lib/nuxt';
import {stores} from '../lib/pinia';

if (import.meta.env.E2E_WEB === 'solid') {
	Object.assign(document.querySelector('#app')!, {app: {$router: useRouter(), $customFetch: useNuxtApp().$customFetch, $pinia: {state: {value: stores}}}});
}
