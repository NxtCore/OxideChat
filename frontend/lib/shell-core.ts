export interface StageOperation {
	kind: 'write' | 'rename' | 'delete';
	path: string;
	to?: string;
	data?: Uint8Array;
}

export function stageOperations(updates: string, code?: Uint8Array): StageOperation[] {
	if (!code) {
		return [
			{kind: 'delete', path: `${updates}/next.nshpkg`},
			{kind: 'delete', path: `${updates}/next.part`},
			{kind: 'delete', path: `${updates}/trying.nshpkg`},
			{kind: 'delete', path: `${updates}/current.nshpkg`},
		];
	}
	return [
		{kind: 'write', path: `${updates}/next.part`, data: code},
		{kind: 'rename', path: `${updates}/next.part`, to: `${updates}/next.nshpkg`},
	];
}

export function exceedsSize(size: number, max: number): boolean {
	return size > max;
}

export function isInterface(value: unknown): value is {version: string; runtime: string; sha256: string} {
	if (typeof value !== 'object' || value === null) return false;
	const v = value as Record<string, unknown>;
	return (
		typeof v.version === 'string' && v.version.trim().length > 0 &&
		typeof v.runtime === 'string' && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(v.runtime) &&
		typeof v.sha256 === 'string' && /^[a-f0-9]{64}$/.test(v.sha256)
	);
}

export class Generation {
	private value = 0;
	bump(): void {
		this.value++;
	}
	current(): number {
		return this.value;
	}
	stale(since: number): boolean {
		return this.value !== since;
	}
}

export class FollowState {
	private known: string;
	constructor(private readonly original: string) {
		this.known = original;
	}
	get current(): string {
		return this.known;
	}
	offer(sha256: string): boolean {
		if (sha256 === this.known) return false;
		this.known = sha256;
		return true;
	}
	fail(): void {
		this.known = this.original;
	}
}
