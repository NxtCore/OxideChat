import './app.css';
import '../main';
import {useNuxtApp, useRouter} from '../lib/nuxt';
import {stores} from '../lib/pinia';

// The end-to-end tests change pages, send requests and read the stores through these, as through Vue's own handle on its root element.
if (import.meta.env.E2E_WEB === 'solid') {
	Object.assign(document.querySelector('#app')!, {app: {$router: useRouter(), $customFetch: useNuxtApp().$customFetch, $pinia: {state: {value: stores}}}});
}
