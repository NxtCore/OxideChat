/**
 * Does work at once while the current tick has time for it, and the rest in later ticks, so the
 * screen does not stand still. Work put off gives `undefined`; `done` tells to ask for it again.
 */
export function inTicks<T extends string | null>(done: () => void, budget = 16) {
	const waiting = new Map<string, () => T>();
	const ready = new Map<string, T | undefined>();
	let spent = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let chars = 0;
	const limit = 2 * 1024 * 1024;
	const clear = () => {
		clearTimeout(timer);
		timer = undefined;
		spent = 0;
		chars = 0;
		waiting.clear();
		ready.clear();
	};

	const measured = (work: () => T) => {
		const start = Date.now();
		try {
			return work();
		} finally {
			spent += Date.now() - start;
		}
	};
	const tick = () => {
		spent = 0;
		const [next] = waiting;
		if (!next) {
			clear();
			return;
		}
		waiting.delete(next[0]);
		const result = measured(next[1]);
		const size = result?.length ?? 0;
		if (chars + size <= limit) {
			ready.set(next[0], result);
			chars += size;
		} else {
			ready.set(next[0], undefined);
		}
		timer = setTimeout(tick, 5);
		if (!waiting.size) done();
	};

	const run = (key: string, work: () => T): T | undefined => {
		if (ready.has(key)) return ready.get(key);
		if (waiting.has(key)) return undefined;
		timer ??= setTimeout(tick, 5);
		if (spent < budget) return measured(work);
		if (waiting.size + ready.size >= 256 || chars + key.length > limit) return undefined;
		chars += key.length;
		waiting.set(key, work);
		return undefined;
	};
	return Object.assign(run, {clear});
}
