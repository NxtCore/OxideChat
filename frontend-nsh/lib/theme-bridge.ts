// The theme store writes the theme to the page's body, as in the web app. NSH's theme follows the body.
import {setColorScheme, setTheme, untracked} from 'nsh';
import base from '../theme.json';
import {useThemeStore} from '../stores/theme';
import {document, native, window} from './browser';
import {showScheme, systemScheme} from './scheme';

function sync() {
	const body = document.body;
	const mode = body.classList.contains('dark') ? 'dark' : 'light';
	const own: Record<string, string> = {};
	for (const name of Array.from(body.style as string[])) {
		if (name.startsWith('--')) own[name.slice(2)] = body.style.getPropertyValue(name).trim();
	}
	const colors = Object.fromEntries(Object.entries(own).filter(([name]) => name in base.cssVars.light));
	const vars: Record<string, string> = {...base.cssVars.theme};
	if (own.radius) {
		const radius = parseFloat(own.radius) * (own.radius.endsWith('rem') ? 16 : 1);
		Object.assign(vars, {
			radius: `${radius}px`,
			'radius-sm': `${Math.max(0, radius - 4)}px`,
			'radius-md': `${Math.max(0, radius - 2)}px`,
			'radius-lg': `${radius}px`,
			'radius-xl': `${radius + 4}px`,
		});
	}
	try {
		setTheme({...base, cssVars: {theme: vars, light: {...base.cssVars.light, ...colors}, dark: {...base.cssVars.dark, ...colors}}});
	} catch (error) {
		console.warn('This theme has a value NSH cannot read:', error);
	}
	if (!native) return setColorScheme(mode);
	const follows = useThemeStore().modePreference === 'system' && untracked(systemScheme) === mode;
	showScheme(follows ? 'system' : mode);
}

export function startTheme() {
	sync();
	new window.MutationObserver(sync).observe(document.body, {attributes: true, attributeFilter: ['class', 'style']});
}
