export function niceTicks(max: number, count = 4): number[] {
	if (!(max > 0)) return [0, 1];
	const raw = max / count;
	const magnitude = 10 ** Math.floor(Math.log10(raw));
	const step = ([1, 2, 2.5, 5, 10].find(n => n * magnitude >= raw * (1 - 1e-9)) ?? 10) * magnitude;
	return Array.from({length: Math.ceil(max / step - 1e-9) + 1}, (_, i) => Number((i * step).toPrecision(12)));
}
