export function niceTicks(max: number, count = 4): number[] {
	if (!(max > 0)) return [0, 1];
	const raw = max / count;
	const magnitude = 10 ** Math.floor(Math.log10(raw));
	const step = ([1, 2, 2.5, 5, 10].find(n => n * magnitude >= raw * (1 - 1e-9)) ?? 10) * magnitude;
	return Array.from({length: Math.ceil(max / step - 1e-9) + 1}, (_, i) => Number((i * step).toPrecision(12)));
}

export function niceRangeTicks(min: number, max: number, count = 4): number[] {
	if (min >= 0) return niceTicks(max, count);
	if (max <= 0) {
		return niceTicks(-min, count)
			.map(v => (v === 0 ? 0 : -v))
			.reverse();
	}
	const span = max - min;
	const raw = span / count;
	const magnitude = 10 ** Math.floor(Math.log10(raw));
	const step = ([1, 2, 2.5, 5, 10].find(n => n * magnitude >= raw * (1 - 1e-9)) ?? 10) * magnitude;
	const start = Math.floor(min / step + 1e-9) * step;
	const end = Math.ceil(max / step - 1e-9) * step;
	const ticks: number[] = [];
	for (let v = start; v <= end + step * 1e-6; v += step) {
		ticks.push(Math.abs(v) < 1e-12 ? 0 : Number(v.toPrecision(12)));
	}
	return ticks;
}
