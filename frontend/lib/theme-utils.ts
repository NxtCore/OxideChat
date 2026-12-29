import {sessionAbortController} from '../../legacy/utils/inflight';
import type {ThemeCssVars, FetchedTheme} from '../../legacy/types/chat';

export const THEME_URLS = [
	'https://tweakcn.com/themes/cmk8z9ndk000204jw8g884fcy',
	'https://tweakcn.com/editor/theme?theme=mono',
	'https://tweakcn.com/editor/theme?theme=t3-chat',
	'https://tweakcn.com/editor/theme?theme=tangerine',
	'https://tweakcn.com/editor/theme?theme=perpetuity',
	'https://tweakcn.com/editor/theme?theme=modern-minimal',
	'https://tweakcn.com/r/themes/vintage-paper.json',
	'https://tweakcn.com/r/themes/amethyst-haze.json',
	'https://tweakcn.com/editor/theme?theme=caffeine',
	'https://tweakcn.com/editor/theme?theme=quantum-rose',
	'https://tweakcn.com/editor/theme?theme=claymorphism',
	'https://tweakcn.com/editor/theme?theme=pastel-dreams',
	'https://tweakcn.com/editor/theme?theme=supabase',
	'https://tweakcn.com/editor/theme?theme=vercel',
	'https://tweakcn.com/editor/theme?theme=cyberpunk',
];

export function hasThemeVars(cssVars: ThemeCssVars): boolean {
	return Object.keys(cssVars.light).length > 0 || Object.keys(cssVars.dark).length > 0;
}

function sortedVars(vars: Record<string, string | undefined>): string {
	return JSON.stringify(Object.entries(vars).sort(([a], [b]) => a.localeCompare(b)));
}

export function isSameTheme(a: ThemeCssVars, b: ThemeCssVars): boolean {
	return (['theme', 'light', 'dark'] as const).every(group => sortedVars(a[group]) === sortedVars(b[group]));
}

export function convertToThemeCssVars(externalTheme: any): ThemeCssVars {
	if (externalTheme.cssVars) {
		return {
			theme: externalTheme.cssVars.theme || {},
			light: externalTheme.cssVars.light || {},
			dark: externalTheme.cssVars.dark || {},
		};
	}
	throw new Error('Unsupported theme format');
}

export function getThemeName(themeData: any, url: string): string {
	if (themeData.name) {
		return themeData.name.replace(/[-_]/g, ' ').replace(/\b\w/g, (l: string) => l.toUpperCase());
	}
	return 'Custom Theme';
}

export async function fetchThemeFromUrl(url: string): Promise<FetchedTheme> {
	const baseUrl = 'https://tweakcn.com/r/themes/';
	const isBuiltInUrl = url.includes('editor/theme?theme=');
	const transformedUrl =
		url.replace('https://tweakcn.com/editor/theme?theme=', baseUrl).replace('https://tweakcn.com/themes/', baseUrl) + (isBuiltInUrl ? '.json' : '');

	const controller = sessionAbortController();
	try {
		const response = await fetch(transformedUrl, {signal: controller.signal});
		if (!response.ok) {
			throw new Error(`HTTP ${response.status}: ${response.statusText}`);
		}
		const themeData = await response.json();
		const cssVars = convertToThemeCssVars(themeData);
		const themeName = getThemeName(themeData, url);
		return {
			name: themeName,
			preset: {cssVars},
			url,
			type: THEME_URLS.includes(url) ? 'built-in' : 'custom',
		};
	} catch (err) {
		const errorMessage = err instanceof Error ? err.message : 'Failed to fetch theme';
		return {
			name: getThemeName({}, url),
			preset: {cssVars: {theme: {}, light: {}, dark: {}}},
			url,
			error: errorMessage,
			type: THEME_URLS.includes(url) ? 'built-in' : 'custom',
		};
	} finally {
		controller.abort();
	}
}

export function extractThemeColors(cssVars: ThemeCssVars, mode: 'light' | 'dark'): string[] {
	const colors: string[] = [];
	const modeVars = mode === 'light' ? cssVars.light : cssVars.dark;
	const colorKeys = ['primary', 'accent', 'secondary', 'background', 'muted', 'destructive', 'border', 'card', 'popover'];
	const currentVars = {...cssVars.theme, ...modeVars};

	colorKeys.forEach(key => {
		const colorValue = currentVars[key];
		if (colorValue && colors.length < 5) {
			if (colorValue.includes('hsl') || colorValue.includes('oklch')) {
				colors.push(colorValue);
			} else {
				colors.push(colorValue);
			}
		}
	});

	return colors.slice(0, 5);
}
