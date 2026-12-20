import {readFileSync, readdirSync} from 'node:fs';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const frontendDir = resolve(__dirname, '..');

function parseColor(value) {
	const trimmed = value.trim();
	if (trimmed.startsWith('#')) {
		const raw = trimmed.slice(1);
		const hex = raw.length === 3 ? raw.split('').map(c => c + c).join('') : raw;
		if (hex.length !== 6) return null;
		const r = Number.parseInt(hex.slice(0, 2), 16);
		const g = Number.parseInt(hex.slice(2, 4), 16);
		const b = Number.parseInt(hex.slice(4, 6), 16);
		if ([r, g, b].some(Number.isNaN)) return null;
		return [r, g, b];
	}
	const rgbMatch = trimmed.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i);
	if (rgbMatch) {
		return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
	}
	return null;
}

function relativeLuminance([r, g, b]) {
	const channel = c => {
		const s = c / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(a, b) {
	const la = relativeLuminance(a);
	const lb = relativeLuminance(b);
	return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function extractBlockTokens(css, selector) {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`));
	if (!match) {
		throw new Error(`Could not locate CSS block for ${selector}`);
	}
	const tokens = {};
	for (const line of match[1].split('\n')) {
		const tokenMatch = line.match(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/i);
		if (tokenMatch) {
			tokens[tokenMatch[1]] = tokenMatch[2].trim();
		}
	}
	return tokens;
}

function readableForeground(color) {
	const rgb = parseColor(color);
	if (!rgb) return 'rgb(255, 255, 255)';
	const darkFg = [23, 23, 23];
	const lightFg = [255, 255, 255];
	return contrastRatio(rgb, darkFg) >= contrastRatio(rgb, lightFg) ? 'rgb(23, 23, 23)' : 'rgb(255, 255, 255)';
}

function clampAccentForBackground(color, mode, minContrast = 4.5) {
	const rgb = parseColor(color);
	if (!rgb) return color;
	const bg = mode === 'dark' ? [18, 18, 18] : [252, 252, 252];
	const toHex = ([r, g, b]) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
	if (contrastRatio(rgb, bg) >= minContrast) return toHex(rgb);
	const target = mode === 'dark' ? [255, 255, 255] : [0, 0, 0];
	let lo = 0;
	let hi = 1;
	let best = target;
	for (let i = 0; i < 16; i++) {
		const mid = (lo + hi) / 2;
		const candidate = [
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

function walkVueFiles(dir) {
	const out = [];
	for (const entry of readdirSync(dir, {withFileTypes: true})) {
		const fullPath = join(dir, entry.name);
		if (entry.isDirectory()) out.push(...walkVueFiles(fullPath));
		else if (entry.name.endsWith('.vue')) out.push(fullPath);
	}
	return out;
}

const failures = [];

const cssPath = join(frontendDir, 'assets/css/tailwind.css');
const cssText = readFileSync(cssPath, 'utf8');
const lightTokens = extractBlockTokens(cssText, ':root');
const darkTokens = extractBlockTokens(cssText, '.dark');

const textPairs = [
	['--foreground', '--background'],
	['--card-foreground', '--card'],
	['--popover-foreground', '--popover'],
	['--primary-foreground', '--primary'],
	['--primary', '--background'],
	['--secondary-foreground', '--secondary'],
	['--muted-foreground', '--muted'],
	['--muted-foreground', '--background'],
	['--accent-foreground', '--accent'],
	['--destructive-foreground', '--destructive'],
	['--destructive', '--background'],
	['--success-foreground', '--success'],
	['--success', '--background'],
	['--warning-foreground', '--warning'],
	['--warning', '--background'],
	['--sidebar-foreground', '--sidebar'],
	['--sidebar-primary-foreground', '--sidebar-primary'],
	['--sidebar-accent-foreground', '--sidebar-accent'],
];

const nonTextPairs = [
	['--border', '--background'],
	['--border', '--card'],
	['--input', '--background'],
	['--input', '--card'],
	['--ring', '--background'],
	['--sidebar-border', '--sidebar'],
	['--sidebar-ring', '--sidebar'],
	['--chart-1', '--card'],
	['--chart-2', '--card'],
	['--chart-3', '--card'],
	['--chart-4', '--card'],
	['--chart-5', '--card'],
	['--viz-1', '--card'],
	['--viz-2', '--card'],
	['--viz-3', '--card'],
	['--viz-4', '--card'],
	['--viz-5', '--card'],
	['--viz-6', '--card'],
	['--viz-7', '--card'],
	['--viz-8', '--card'],
];

function checkPairs(modeName, tokens, pairs, minRatio) {
	for (const [fgKey, bgKey] of pairs) {
		const fgVal = tokens[fgKey];
		const bgVal = tokens[bgKey];
		if (!fgVal || !bgVal) {
			failures.push(`[${modeName}] Missing token for pair ${fgKey} / ${bgKey}`);
			continue;
		}
		const fgRgb = parseColor(fgVal);
		const bgRgb = parseColor(bgVal);
		if (!fgRgb || !bgRgb) {
			failures.push(`[${modeName}] Unparseable color for pair ${fgKey} (${fgVal}) / ${bgKey} (${bgVal})`);
			continue;
		}
		const ratio = contrastRatio(fgRgb, bgRgb);
		if (ratio < minRatio) {
			failures.push(`[${modeName}] ${fgKey} (${fgVal}) on ${bgKey} (${bgVal}) contrast ${ratio.toFixed(2)}:1 < ${minRatio}:1`);
		}
	}
}

checkPairs('light', lightTokens, textPairs, 4.5);
checkPairs('dark', darkTokens, textPairs, 4.5);
checkPairs('light', lightTokens, nonTextPairs, 3.0);
checkPairs('dark', darkTokens, nonTextPairs, 3.0);

const accentSamples = ['#22c55e', '#f59e0b', '#06b6d4', '#10b981', '#f97316', '#3b82f6', '#ec4899'];
for (const mode of ['light', 'dark']) {
	const bg = mode === 'dark' ? [18, 18, 18] : [252, 252, 252];
	for (const hex of accentSamples) {
		const clamped = clampAccentForBackground(hex, mode, 4.5);
		const clampedRgb = parseColor(clamped);
		const fg = readableForeground(clamped);
		const fgRgb = parseColor(fg);
		const bgRatio = contrastRatio(clampedRgb, bg);
		const fgRatio = contrastRatio(fgRgb, clampedRgb);
		if (bgRatio < 4.5) {
			failures.push(`[accent:${mode}] Clamped ${hex} -> ${clamped} vs background ${bgRatio.toFixed(2)}:1 < 4.5:1`);
		}
		if (fgRatio < 4.5) {
			failures.push(`[accent:${mode}] readableForeground(${clamped}) = ${fg} contrast ${fgRatio.toFixed(2)}:1 < 4.5:1`);
		}
	}
}

const pagesDir = join(frontendDir, 'pages');
for (const pageFile of walkVueFiles(pagesDir)) {
	const source = readFileSync(pageFile, 'utf8');
	const hasTitle = /\btitleKey\s*:/.test(source) || /\buseHead\s*\(/.test(source) || /\buseSeoMeta\s*\(/.test(source);
	if (!hasTitle) {
		failures.push(`[titles] ${relative(frontendDir, pageFile)} does not define titleKey or useHead`);
	}
}

if (failures.length > 0) {
	console.error(`Accessibility audit failed with ${failures.length} issue(s):`);
	for (const failure of failures) {
		console.error(`  - ${failure}`);
	}
	process.exit(1);
}

console.log(
	`Accessibility audit passed: ${textPairs.length * 2} text pairs (>=4.5:1), ${nonTextPairs.length * 2} non-text pairs (>=3:1), ${accentSamples.length * 2} accent clamping checks, and ${walkVueFiles(pagesDir).length} pages with titles verified.`,
);
