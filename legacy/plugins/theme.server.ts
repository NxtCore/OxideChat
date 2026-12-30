import {THEME_STORE_KEY} from '~/utils/themeStorage';

/** Sets the theme's class before the first paint: the server does not know the theme, and the theme store starts only after the page has loaded. */
const themeClass = `(function () {
	var saved = null;
	try { saved = JSON.parse(localStorage.getItem('${THEME_STORE_KEY}')); } catch (error) {}
	var mode = (saved && (saved.modePreference || saved.currentMode)) || 'system';
	if (mode === 'system') mode = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
	document.body.classList.add(mode === 'dark' ? 'dark' : 'light');
})()`;

export default defineNuxtPlugin(() => {
	useHead({script: [{innerHTML: themeClass, tagPosition: 'bodyOpen'}]});
});
