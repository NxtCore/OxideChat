// The page element an NSH view is drawn as, for ported code that scrolls, measures or observes one.
// shortcut: reads NSH's private ids on the web, and natively answers with what `measure` last gave, use NSH's own events once the web app is gone.
import {lifecycle} from 'nsh';
import {native, requestAnimationFrame, window} from './browser';

const SKIP = '__v_skip';
const NODE = '__nsh_node';
const found = new WeakMap<object, any>();
const WATCH_MS = 250;

/** The element of a native view: the box and the scroll position it last had. */
class NativeElement {
	isConnected = true;
	clientWidth = 0;
	clientHeight = 0;
	scrollTop = 0;
	scrollHeight = 1e7;
	style = {};
	private rect = {left: 0, top: 0, width: 0, height: 0};
	private measuring?: Promise<typeof this.rect | null>;
	private listeners = new Set<(event: any) => void>();

	constructor(private node: any) {
		this.measure();
		setTimeout(() => lifecycle() !== 'background' && this.measure(), WATCH_MS);
	}

	measure() {
		return (this.measuring ??= this.readBounds().finally(() => (this.measuring = undefined)));
	}

	private async readBounds() {
		const at = await this.node.measure().catch(() => null);
		if (!at) return null;
		const {width, height} = at.bounds.size;
		this.clientWidth = width;
		this.clientHeight = height;
		this.rect = {left: at.pagePosition.x, top: at.pagePosition.y, width, height};
		return this.rect;
	}

	getBoundingClientRect() {
		this.measure();
		const {left, top, width, height} = this.rect;
		return {...this.rect, x: left, y: top, right: left + width, bottom: top + height};
	}

	scrolled(event: any) {
		this.scrollTop = event.offset.y;
		this.scrollHeight = event.contentSize.height;
		this.clientHeight = event.size.height;
		this.listeners.forEach(listener => listener({target: this}));
	}

	addEventListener(type: string, listener: (event: any) => void) {
		if (type === 'scroll') this.listeners.add(listener);
	}

	removeEventListener(_: string, listener: (event: any) => void) {
		this.listeners.delete(listener);
	}

	contains = () => false;
	querySelector = () => null;
	querySelectorAll = () => [];
}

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
	if (native) {
		const element = new NativeElement(node);
		found.set(node, element);
		return element;
	}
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
	// Measured from now on, so that the first tap already finds its box.
	if (native) elementOf(node);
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

const watchers = new Set<() => void>();
let poll: ReturnType<typeof setInterval> | undefined;

function watchBox(target: any, others: any[], changed: (boxes: any[]) => void) {
	const targets = [target, ...others];
	let before: any[] = [];
	let measuring = false;
	const look = async () => {
		if (measuring || lifecycle() === 'background') return;
		measuring = true;
		try {
			const boxes = await Promise.all(targets.map(item => elementOf(item)?.measure()));
			if (!watchers.has(look) || !boxes[0]) return;
			if (boxes.every((box, i) => box?.width === before[i]?.width && box?.height === before[i]?.height && box?.top === before[i]?.top && box?.left === before[i]?.left)) return;
			before = boxes;
			changed(boxes);
		} finally {
			measuring = false;
		}
	};
	watchers.add(look);
	void look();
	poll ??= setInterval(() => watchers.forEach(watch => watch()), WATCH_MS);
	return () => {
		watchers.delete(look);
		if (watchers.size) return;
		clearInterval(poll);
		poll = undefined;
	};
}

abstract class NativeObserving {
	private watches = new Map<any, () => void>();
	protected abstract watch(target: any): () => void;
	observe(target: any) {
		if (!this.watches.has(target)) this.watches.set(target, this.watch(target));
	}
	unobserve(target: any) {
		this.watches.get(target)?.();
		this.watches.delete(target);
	}
	disconnect() {
		this.watches.forEach(stop => stop());
		this.watches.clear();
	}
}

class NativeResizeObserver extends NativeObserving {
	constructor(private callback: (entries: any[]) => void) {
		super();
	}
	protected watch(target: any) {
		return watchBox(target, [], ([box]) => this.callback([{target, contentRect: box}]));
	}
}

class NativeIntersectionObserver extends NativeObserving {
	constructor(
		private callback: (entries: any[]) => void,
		private options?: any
	) {
		super();
	}
	protected watch(target: any) {
		const {root, rootMargin} = this.options ?? {};
		const margin = Math.max(
			0,
			...String(rootMargin ?? '0')
				.split(/\s+/)
				.map(parseFloat)
		);
		return watchBox(target, root ? [root] : [], ([box, frame]) => {
			const top = (frame?.top ?? 0) - margin;
			const bottom = (frame ? frame.top + frame.height : window.innerHeight) + margin;
			this.callback([{target, isIntersecting: box.top <= bottom && box.top + box.height >= top}]);
		});
	}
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

class PageResizeObserver extends Observing {
	protected observer: any;
	constructor(callback: (entries: any[]) => void) {
		super();
		this.observer = new window.ResizeObserver(callback);
	}
}

class PageIntersectionObserver extends Observing {
	protected observer: any;
	constructor(callback: (entries: any[]) => void, options?: any) {
		super();
		this.observer = new window.IntersectionObserver(callback, options?.root ? {...options, root: elementOf(options.root)} : options);
	}
}

export const ResizeObserver: any = native ? NativeResizeObserver : PageResizeObserver;
export const IntersectionObserver: any = native ? NativeIntersectionObserver : PageIntersectionObserver;
