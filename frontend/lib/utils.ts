import {signal, windowSize} from 'nsh';
import {screenHeight} from './screen';
import {twMerge} from 'tailwind-merge';
import {NOTHING, SAME, WINDOW} from './class-names.mjs';

type ClassValue = string | number | null | false | undefined | ClassValue[] | Record<string, any>;

const STATES: [RegExp, string][] = [
	[/data-\[state=open\]:/, 'aria-expanded:'],
	[/data-\[state=checked\]:/, 'checked:'],
	[/data-\[state=(active|selected)\]:/, 'selected:'],
	[/data-\[disabled\]:/, 'disabled:'],
];
/** What a theme sets that NSH fixes when it builds the app: letter spacing in em, shadows by step, and the font for charts. */
export const themed = signal<{tracking: number; shadows: Record<string, string>; font: string | null}>({tracking: 0.025, shadows: {}, font: null});
const TRACKING: Record<string, number> = {tighter: -0.05, tight: -0.025, normal: 0, wide: 0.025, wider: 0.05, widest: 0.1};
const BREAKPOINTS = [1536, 1280, 1024, 768, 640];

/** A length of the page's viewport or root font in px: `90dvh`, `calc(100vw-1rem)`. */
function length(value: string): number | null {
	const {width} = windowSize();
	const height = screenHeight();
	const units: Record<string, number> = {vh: height / 100, dvh: height / 100, svh: height / 100, vw: width / 100, dvw: width / 100, rem: 16, px: 1};
	let total = 0;
	for (const [all, sign, number, unit] of value.replace(/^calc\(|\)$|_/g, '').matchAll(/([+-]?)([\d.]+)([a-z%]*)/g)) {
		if (!all || !(unit in units)) return null;
		total += Number(number) * units[unit] * (sign === '-' ? -1 : 1);
	}
	return Math.round(total * 100) / 100;
}

const seen = new Map<string, string>();

/** One of the web app's classes as the classes NSH has for it. */
function translate(name: string): string {
	const known = seen.get(name);
	if (known !== undefined) return known;
	if (WINDOW.test(name)) {
		return name.replace(/\[(.*)\]/, (all, value) => {
			const px = length(value);
			return px === null ? all : `[${px}px]`;
		});
	}
	// NSH's own `min-h-screen` is not replaced by `lg:min-h-0`, a length is.
	const named = /^(.*?(?:min-|max-)?h-)(?:screen|dvh|svh)$/.exec(name);
	if (named) return `${named[1]}[${screenHeight()}px]`;
	if (name === 'container') return `w-full max-w-[${BREAKPOINTS.find(at => windowSize().width >= at) ?? windowSize().width}px]`;
	const tracking = /^((?:\S+:)?tracking-)([a-z]+)$/.exec(name);
	if (tracking && tracking[2] in TRACKING) return `${tracking[1]}[${Math.round((themed().tracking + TRACKING[tracking[2]]) * 1000) / 1000}em]`;
	const shadow = /^((?:\S+:)?shadow)(-(?:2xs|xs|sm|md|lg|xl|2xl))?$/.exec(name);
	if (shadow) {
		const value = themed().shadows[shadow[0].slice(shadow[1].length - 6)];
		return value ? `${shadow[1]}-[${value.trim().replace(/,\s+/g, ',').replace(/\s+/g, '_')}]` : name;
	}
	const result = SAME[name] ?? (NOTHING.test(name) ? '' : STATES.reduce((value, [from, to]) => value.replace(from, to), name));
	seen.set(name, result);
	return result;
}

function join(values: ClassValue[]): string {
	const out: string[] = [];
	for (const value of values) {
		if (!value) continue;
		if (typeof value === 'string' || typeof value === 'number') out.push(String(value));
		else if (Array.isArray(value)) out.push(join(value));
		else for (const [name, on] of Object.entries(value)) if (on) out.push(name);
	}
	return out.join(' ');
}

/** The class strings that are set, joined, in NSH's classes. */
export function cx(...values: ClassValue[]): string {
	return known(join(values));
}

const known = (classes: string) => classes.split(/\s+/).map(translate).filter(Boolean).join(' ');

/** As `cx`, where a later class replaces an earlier one of the same kind. */
export const cn = (...values: ClassValue[]): string => known(twMerge(join(values)));

/** As `cn`, for the classes a component reads itself (`overflow-auto`, `prose`). */
export const raw = (...values: ClassValue[]): string => twMerge(join(values));
