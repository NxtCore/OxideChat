/**
 * Does work at once while the current tick has time for it, and the rest in later ticks, so the
 * screen does not stand still. Work put off gives `undefined`; `done` tells to ask for it again.
 */
export function inTicks<T>(done: () => void, budget = 16) {
	const waiting = new Map<string, () => T>();
	const ready = new Map<string, T>();
	let spent = 0;
	let ticking = false;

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
			ticking = false;
			ready.clear();
			return;
		}
		waiting.delete(next[0]);
		ready.set(next[0], measured(next[1]));
		setTimeout(tick, 5);
		if (!waiting.size) done();
	};

	return (key: string, work: () => T): T | undefined => {
		if (ready.has(key)) return ready.get(key);
		if (!ticking) {
			ticking = true;
			setTimeout(tick, 5);
		}
		if (spent < budget) return measured(work);
		waiting.set(key, work);
		return undefined;
	};
}
