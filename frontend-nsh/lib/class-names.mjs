// What becomes of the web app's classes that NSH does not know. Plain JavaScript, so that `scripts/serve.mjs` can
// leave them out of NSH's warnings: its build check does not see what `cx` does while the app runs.

/** @type {Record<string, string>} */
export const SAME = {
	'flex-shrink-0': 'shrink-0',
	'whitespace-pre': 'whitespace-nowrap',
	'focus-ring-visible': 'focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring',
	'focus-ring-within': 'focus-within:border-ring focus-within:ring-2 focus-within:ring-ring',
	'sr-only': 'absolute size-px overflow-hidden opacity-0',
	'has-focus-visible:ring-[3px]': 'focus-within:ring-[3px]',
	'has-focus-visible:ring-ring/60': 'focus-within:ring-ring/60',
};
/** Without a meaning in NSH, or done by the component that gets them. */
export const NOTHING =
	/^(break-(all|words)|wrap-anywhere|whitespace-pre-(wrap|line)|(\S+:)?overflow-[xy]-auto|(\S+:)?overflow-auto|overscroll-\S+|resize(-\S+)?|touch-\S+|animate-in|fade-in\S*|slide-in-\S+|zoom-in-\S+|list-(disc|decimal|inside)|activity-(thought|reveal)|drag-handle|max-w-12xl|group-data-\[collapsible=icon\]:hidden|\[view-transition-name:\S+|\[scrollbar-\S+|scroll-\S+|\[&.*|has-\[\S+|transition-\[width\]|align-(top|bottom)|password-strength-indicator|(\S+:)?scroll-m\S*|(\S+:)?not-sr-only)$/;
/** Read by a component: Markdown, animations, popups. */
const COMPONENT = /^((\S+:)?prose(-\S+)?|chat-prose|chonk-\S+|\S*\((--reka-[a-z-]*trigger-width)\)|max-h-\[var\(--reka\S+)$/;
/** Lengths of the window: `90dvh`, `calc(100vw-1rem)`. */
export const WINDOW = /\[[^\]]*\d[sd]?v[hw]/;

/** Whether the port takes care of a class NSH calls unknown. */
export const isHandled = (/** @type {string} */ name) => name in SAME || NOTHING.test(name) || COMPONENT.test(name) || WINDOW.test(name);
