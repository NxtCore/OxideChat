export interface Interface {
	version: string;
	runtime: string;
	sha256: string;
}

export interface Connection {
	server: string;
	sha256: string;
	servers: string[];
	failed?: string;
}

export interface Updates {
	connection(): string;
	check(server: string): Promise<string>;
	install(server: string, sha256: string): Promise<unknown>;
	disconnect(): unknown;
	verify(): unknown;
}

export type Verification = 'ok' | 'failed' | 'empty' | 'restored';
export type Failure = 'invalid' | 'unreachable' | 'damaged' | 'unsupported' | 'outdated' | 'failed';

const failures = new Set<string>(['invalid', 'unreachable', 'damaged', 'unsupported', 'outdated', 'failed']);

export function isFailure(value: unknown): value is Failure {
	return typeof value === 'string' && failures.has(value);
}

export function isInterface(value: unknown): value is Interface {
	if (typeof value !== 'object' || value === null) return false;
	const v = value as Record<string, unknown>;
	return (
		typeof v.version === 'string' && v.version.trim().length > 0 &&
		typeof v.runtime === 'string' && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(v.runtime) &&
		typeof v.sha256 === 'string' && /^[a-f0-9]{64}$/.test(v.sha256)
	);
}

export function isConnection(value: unknown): value is Connection {
	if (typeof value !== 'object' || value === null) return false;
	const v = value as Record<string, unknown>;
	return (
		typeof v.server === 'string' && v.server.length > 0 &&
		typeof v.sha256 === 'string' && /^(?:[a-f0-9]{64})?$/.test(v.sha256) &&
		Array.isArray(v.servers) && v.servers.every(server => typeof server === 'string') &&
		(v.failed === undefined || typeof v.failed === 'string' && /^[a-f0-9]{64}$/.test(v.failed))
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

export class CommitQueue {
	private tail: Promise<void> = Promise.resolve();

	add<T>(operation: () => Promise<T>): Promise<T> {
		const result = this.tail.then(
			() => operation(),
			() => operation()
		);
		this.tail = result.then(
			() => undefined,
			() => undefined
		);
		return result;
	}
}

export interface FollowOffer {
	readonly sha256: string;
	accepted: boolean;
}

export class FollowState {
	private known: string;
	private pending: FollowOffer | null = null;

	constructor(original: string) {
		this.known = original;
	}

	get current(): string {
		return this.known;
	}

	offer(sha256: string): FollowOffer | null {
		if (sha256 === this.known) {
			this.pending = null;
			return null;
		}
		if (this.pending?.sha256 === sha256) return null;
		const offer = {sha256, accepted: false};
		this.pending = offer;
		return offer;
	}

	accept(offer: FollowOffer): boolean {
		if (this.pending !== offer || offer.accepted) return false;
		offer.accepted = true;
		return true;
	}

	valid(offer: FollowOffer): boolean {
		return this.pending === offer;
	}

	fail(offer: FollowOffer): void {
		if (this.pending === offer) this.pending = null;
	}

	complete(offer: FollowOffer): void {
		if (!offer.accepted) return;
		this.known = offer.sha256;
		if (this.pending === offer) this.pending = null;
	}
}
