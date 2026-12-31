export type Status = 'pass' | 'fail' | 'skip' | 'info';

export interface Result {
	id: string;
	status: Status;
	detail: unknown;
	ms: number;
}

const results = new Map<string, Result>();
const list = document.getElementById('results')!;

export function record(id: string, status: Status, detail: unknown, ms = 0): void {
	results.set(id, {id, status, detail, ms: Math.round(ms)});
	let item = document.getElementById(`result-${id}`);
	if (!item) {
		item = document.createElement('li');
		item.id = `result-${id}`;
		list.append(item);
	}
	item.className = status;
	const small = document.createElement('small');
	small.textContent = typeof detail === 'string' ? detail : JSON.stringify(detail);
	item.replaceChildren(`${status.toUpperCase()} ${id}`, small);
}

export class Skip extends Error {}

export function check(condition: unknown, detail: unknown): asserts condition {
	if (!condition) throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
}

export async function test(id: string, run: () => Promise<unknown>): Promise<void> {
	const start = performance.now();
	try {
		record(id, 'pass', (await run()) ?? '', performance.now() - start);
	} catch (error) {
		const office = error as {code?: string; message?: string; debugInfo?: {errorLocation?: string}};
		const message = [office.code, office.message, office.debugInfo?.errorLocation].filter(Boolean).join(' | ');
		record(id, error instanceof Skip ? 'skip' : 'fail', message || String(error), performance.now() - start);
	}
}

export function report() {
	return {
		platform: `${Office.context?.host ?? 'NoHost'}-${Office.context?.platform ?? 'browser'}`,
		createdAt: new Date().toISOString(),
		results: [...results.values()],
	};
}
