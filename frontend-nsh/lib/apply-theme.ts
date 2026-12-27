import {window} from './browser';
import type {ThemeCssVars} from '../../frontend/types/chat';

export type ThemeMode = 'dark' | 'light';
export type ThemePreference = ThemeMode | 'system';

export interface ThemeState {
	currentMode: ThemeMode;
	cssVars: ThemeCssVars;
}

export function applyThemeToElement(themeState: ThemeState, element: HTMLElement) {
	if (!element) return;

	Object.entries(themeState.cssVars.theme).forEach(([key, value]) => {
		element.style.setProperty(`--${key}`, value);
	});

	const modeVars = themeState.cssVars[themeState.currentMode];
	Object.entries(modeVars).forEach(([key, value]) => {
		if (key in themeState.cssVars.theme) {
			return;
		}
		element.style.setProperty(`--${key}`, value);
	});

	element.setAttribute('data-theme', themeState.currentMode);

	if (themeState.currentMode === 'dark') {
		element.classList.add('dark');
		element.classList.remove('light');
	} else {
		element.classList.add('light');
		element.classList.remove('dark');
	}
}

export function clearThemeFromElement(element: HTMLElement) {
	if (!element) return;

	const style = element.style;
	const propsToRemove: string[] = [];

	for (let i = 0; i < style.length; i++) {
		const prop = style[i];
		if (prop.startsWith('--')) {
			propsToRemove.push(prop);
		}
	}

	propsToRemove.forEach(prop => style.removeProperty(prop));
}

export function getSystemTheme(): ThemeMode {
	if (typeof window === 'undefined') return 'light';
	return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

const ACCENT_VARS = ['--primary', '--primary-foreground', '--ring', '--sidebar-primary', '--sidebar-primary-foreground'];
const DARK_FG: [number, number, number] = [23, 23, 23];
const LIGHT_FG: [number, number, number] = [255, 255, 255];
const LIGHT_BG: [number, number, number] = [252, 252, 252];
const DARK_BG: [number, number, number] = [18, 18, 18];

function parseColorRgb(color: string): [number, number, number] | null {
	const trimmed = color.trim();
	if (trimmed.startsWith('#')) {
		const normalized = trimmed.slice(1);
		const full =
			normalized.length === 3
				? normalized
						.split('')
						.map(c => c + c)
						.join('')
				: normalized;
		if (full.length !== 6) return null;
		const r = parseInt(full.slice(0, 2), 16);
		const g = parseInt(full.slice(2, 4), 16);
		const b = parseInt(full.slice(4, 6), 16);
		if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
		return [r, g, b];
	}
	const rgbMatch = trimmed.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i);
	if (rgbMatch) {
		return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
	}
	return null;
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
	const channel = (c: number) => {
		const s = c / 255;
		return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
	};
	return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
	const la = relativeLuminance(a);
	const lb = relativeLuminance(b);
	const lighter = Math.max(la, lb);
	const darker = Math.min(la, lb);
	return (lighter + 0.05) / (darker + 0.05);
}

export function readableForeground(color: string): string {
	const rgb = parseColorRgb(color);
	if (!rgb) return 'rgb(255, 255, 255)';
	const darkContrast = contrastRatio(rgb, DARK_FG);
	const lightContrast = contrastRatio(rgb, LIGHT_FG);
	return darkContrast >= lightContrast ? 'rgb(23, 23, 23)' : 'rgb(255, 255, 255)';
}

function toHex([r, g, b]: [number, number, number]): string {
	return (
		'#' +
		[r, g, b]
			.map(v =>
				Math.max(0, Math.min(255, Math.round(v)))
					.toString(16)
					.padStart(2, '0')
			)
			.join('')
	);
}

export function clampAccentForBackground(color: string, mode: ThemeMode, minContrast = 4.5): string {
	const rgb = parseColorRgb(color);
	if (!rgb) return color;
	const bg = mode === 'dark' ? DARK_BG : LIGHT_BG;
	if (contrastRatio(rgb, bg) >= minContrast) {
		return toHex(rgb);
	}
	const target: [number, number, number] = mode === 'dark' ? [255, 255, 255] : [0, 0, 0];
	let lo = 0;
	let hi = 1;
	let best: [number, number, number] = target;
	for (let i = 0; i < 16; i++) {
		const mid = (lo + hi) / 2;
		const candidate: [number, number, number] = [
			Math.round(rgb[0] + (target[0] - rgb[0]) * mid),
			Math.round(rgb[1] + (target[1] - rgb[1]) * mid),
			Math.round(rgb[2] + (target[2] - rgb[2]) * mid),
		];
		if (contrastRatio(candidate, bg) >= minContrast) {
			best = candidate;
			hi = mid;
		} else {
			lo = mid;
		}
	}
	return toHex(best);
}

export function clearAccentFromElement(element: HTMLElement) {
	if (!element) return;
	ACCENT_VARS.forEach(prop => element.style.removeProperty(prop));
}

export function applyAccentToElement(color: string | null, element: HTMLElement) {
	if (!element || !color) return;
	const mode: ThemeMode = element.classList.contains('dark') || element.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
	const clamped = clampAccentForBackground(color, mode, 4.5);
	const foreground = readableForeground(clamped);
	element.style.setProperty('--primary', clamped);
	element.style.setProperty('--primary-foreground', foreground);
	element.style.setProperty('--ring', clamped);
	element.style.setProperty('--sidebar-primary', clamped);
	element.style.setProperty('--sidebar-primary-foreground', foreground);
}
