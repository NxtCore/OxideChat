// The page element an NSH view is drawn as, for ported code that scrolls, measures or observes one.
// shortcut: reads NSH's private ids and works on the web only, use `measure`, `reveal` and `onLayout` for native targets.
import {requestAnimationFrame, window} from './browser';

const SKIP = '__v_skip';
const NODE = '__nsh_node';
const found = new WeakMap<object, any>();

function idOf(node: any): number | undefined {
	const get = WeakMap.prototype.get;
	let id: number | undefined;
	WeakMap.prototype.get = function (this: any, key: any) {
		const value = get.call(this, key);
		if (key === node && typeof value === 'number') id = value;
		return value;
	};
	try {
		node.measure().catch(() => {});
	} finally {
		WeakMap.prototype.get = get;
	}
	return id;
}

export function elementOf(ref: any): any {
	const node = ref?.[NODE] ?? ref;
	if (!node?.measure) return null;
	const known = found.get(node);
	if (known?.isConnected) return known;
	const id = idOf(node);
	if (id === undefined) return null;
	const walker = window.document.createTreeWalker(window.document.body, 1);
	while (walker.nextNode()) {
		if (walker.currentNode._id === id) {
			found.set(node, walker.currentNode);
			return walker.currentNode;
		}
	}
	return null;
}

function whenDrawn(ref: any, use: (element: any) => void, tries = 60) {
	const element = elementOf(ref);
	if (element) use(element);
	else if (tries) requestAnimationFrame(() => whenDrawn(ref, use, tries - 1));
}

const rows = (element: any): any[] => {
	const children = Array.from(element?.children ?? []).filter((child: any) => !child.classList.contains('nsh-spacer'));
	return children.length === 1 && !(children[0] as any).dataset.testid ? rows(children[0]) : children;
};

/** An NSH ref that also answers as the element: `scrollTop`, `getBoundingClientRect()`, `querySelector()`. */
export function dom(node: any): any {
	if (!node?.measure || node[NODE]) return node;
	return new Proxy(node, {
		get(target, key) {
			if (key === SKIP) return true;
			if (key === NODE) return target;
			if (key === '$el') return elementOf(target);
			if (key === 'children') return rows(elementOf(target));
			if (key === 'addEventListener')
				return (type: string, listener: any, options: any) => whenDrawn(target, element => element.addEventListener(type, listener, options));
			if (key === 'removeEventListener') return (type: string, listener: any, options: any) => elementOf(target)?.removeEventListener(type, listener, options);
			// NSH puts back a scroll position it did not set itself.
			if (key === 'scrollTo')
				return (to: any, y?: number) =>
					target.scrollTo(typeof to === 'object' ? {x: to.left, y: to.top, animated: to.behavior === 'smooth'} : {x: to, y, animated: false});
			const element = key in target ? null : elementOf(target);
			if (key === 'getBoundingClientRect' && !element) return () => new window.DOMRect();
			const value = element && key in element ? element[key] : target[key];
			return typeof value === 'function' ? value.bind(element && key in element ? element : target) : value;
		},
	});
}

abstract class Observing {
	protected abstract observer: any;
	observe(target: any) {
		whenDrawn(target, element => this.observer?.observe(element));
	}
	unobserve(target: any) {
		const element = elementOf(target);
		if (element) this.observer?.unobserve(element);
	}
	disconnect() {
		this.observer?.disconnect();
		this.observer = null;
	}
}

export class ResizeObserver extends Observing {
	protected observer: any;
	constructor(callback: (entries: any[]) => void) {
		super();
		this.observer = new window.ResizeObserver(callback);
	}
}

export class IntersectionObserver extends Observing {
	protected observer: any;
	constructor(callback: (entries: any[]) => void, options?: any) {
		super();
		this.observer = new window.IntersectionObserver(callback, options?.root ? {...options, root: elementOf(options.root)} : options);
	}
}
