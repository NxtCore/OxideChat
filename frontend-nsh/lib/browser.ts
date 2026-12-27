// NSH runs the app in a hidden frame of the page. These are the page's own window and document,
// for the few things NSH has no module for: downloads, page navigation, cookies, global keys.
const page: any = (globalThis as any).window?.parent ?? globalThis;

const inputs = new Map<string, {focus: () => void}>();

export function registerInput(id: string, node: {focus: () => void}) {
	inputs.set(id, node);
	return () => {
		if (inputs.get(id) === node) inputs.delete(id);
	};
}

export const window: any = page;

export const navigator: any = page.navigator;

export const document: any = page.document
	? new Proxy(page.document, {
			get(target, key) {
				if (key === 'getElementById') return (id: string) => inputs.get(id) ?? target.getElementById(id);
				const value = target[key];
				return typeof value === 'function' ? value.bind(target) : value;
			},
			set(target, key, value) {
				target[key] = value;
				return true;
			},
		})
	: undefined;

export const requestAnimationFrame = (fn: (time: number) => void): number => page.requestAnimationFrame(fn);
export const cancelAnimationFrame = (id: number) => page.cancelAnimationFrame(id);
