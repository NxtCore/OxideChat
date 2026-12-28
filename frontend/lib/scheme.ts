import {colorScheme, effect, setColorScheme, signal, untracked} from 'nsh';

const SETTLE_MS = 200;
let shown: 'light' | 'dark' | 'system' = 'system';
let settling: ReturnType<typeof setTimeout>;

/** The system's scheme, as last seen: `colorScheme()` tells the app's own while it shows one. */
export const systemScheme = signal(untracked(colorScheme));

// The host reports a scheme the app set a moment later, so only the last of several reports counts.
effect(() => {
	colorScheme();
	clearTimeout(settling);
	settling = setTimeout(() => {
		if (shown === 'system') systemScheme.set(untracked(colorScheme));
	}, SETTLE_MS);
});

export function showScheme(scheme: 'light' | 'dark' | 'system') {
	if (scheme === shown) return;
	shown = scheme;
	setColorScheme(scheme);
}
