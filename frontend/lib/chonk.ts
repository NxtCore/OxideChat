import {createMotion, effect, untracked} from 'nsh';

/** The `chonk-*` animations of the web app's stylesheet. `chonk-run` crosses `distance` pixels, from 12 px off the left edge. */
const MOTIONS: Record<string, (distance: number) => any> = {
	'chonk-breathe': () => ({duration: 3200, iterations: 'infinite', easing: 'easeInOut', keyframes: {scaleY: [1, 1.06, 1]}}),
	'chonk-settle': () => ({
		duration: 1600,
		easing: 'easeOut',
		keyframes: {
			opacity: [0, {offset: 0.15, value: 1}, 1],
			translateX: [80, {offset: 0.2, value: 56}, {offset: 0.4, value: 36}, {offset: 0.6, value: 56}, {offset: 0.75, value: 0}, 0],
			translateY: [0, {offset: 0.2, value: -2}, {offset: 0.4, value: 0}, {offset: 0.6, value: -2}, {offset: 0.75, value: 0}, 0],
			scaleX: [1, {offset: 0.6, value: 1}, {offset: 0.75, value: 0.9}, {offset: 0.88, value: 1.1}, 1],
			scaleY: [1, {offset: 0.6, value: 1}, {offset: 0.75, value: 1.15}, {offset: 0.88, value: 0.85}, 1],
		},
	}),
	'chonk-twitch': () => ({
		duration: 1200,
		iterations: 'infinite',
		easing: 'easeInOut',
		keyframes: {rotate: ['0deg', {offset: 0.8, value: '0deg'}, {offset: 0.85, value: '-3deg'}, {offset: 0.9, value: '2deg'}, '0deg']},
	}),
	'chonk-peek': () => ({duration: 300, easing: 'easeOut', keyframes: {opacity: [0, 1], translateY: [12, 0]}}),
	'chonk-run': distance => ({
		duration: 1350,
		easing: 'linear',
		keyframes: {translateX: [12, distance - 56], opacity: [0, {offset: 0.1, value: 1}, {offset: 0.9, value: 1}, 0], ...hops(0.87)},
	}),
	'chonk-run-family': distance => ({
		duration: 1350,
		easing: 'linear',
		keyframes: {
			translateX: [12, distance - 133],
			opacity: [0, {offset: 0.1, value: 1}, 1],
			scale: [1, {offset: 0.84, value: 1}, {offset: 0.92, value: 0.9}, 0.8],
			...hops(0.84),
		},
	}),
};

function hops(last: number) {
	const up = [0.12, 0.37, 0.62, last];
	const steps = [...up, 0.25, 0.5, 0.75].sort((a, b) => a - b);
	return {
		translateY: [0, ...steps.map(offset => ({offset, value: up.includes(offset) ? -4 : 0})), 0],
		rotate: ['0deg', ...steps.map(offset => ({offset, value: up.includes(offset) ? '-4deg' : '2deg'})), '0deg'],
	};
}

/** Plays the `chonk-*` animation a class list names; the last one wins, as in the stylesheet. */
export function useChonkMotion(classes: () => string, options: {distance?: () => number; onEnd?: (event: any) => void} = {}) {
	const motion = createMotion();
	const name = () =>
		classes()
			.split(/\s+/)
			.filter(part => part in MOTIONS)
			.at(-1);
	let playing: string | undefined;
	effect(() => {
		const next = name();
		if (next === playing) return;
		playing = next;
		if (!next) return motion.stop?.();
		const spec = MOTIONS[next]!(untracked(() => options.distance?.() ?? 0));
		void motion.play(spec).then((finished: any) => {
			if (finished !== false && playing === next && spec.iterations !== 'infinite') options.onEnd?.({animationName: next});
		});
	});
	return motion;
}
