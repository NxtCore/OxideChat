import './app.css';
import '../main';
import {useNuxtApp, useRouter} from '../lib/nuxt';

// The end-to-end tests change pages and send requests through these, as through Vue's own handle on its root element.
Object.assign(document.querySelector('#app')!, {app: {$router: useRouter(), $customFetch: useNuxtApp().$customFetch}});
