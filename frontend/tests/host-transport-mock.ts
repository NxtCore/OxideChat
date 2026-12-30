import type {TransportApi} from '../lib/host-transport';

export interface MockTransportOptions {
	startError?: string;
	metaResponse?: {status: number; status_text: string; headers: [string, string][]};
	metaError?: string;
	deferMeta?: boolean;
	chunks?: string[];
	readError?: string;
	deferReads?: boolean;
	clearOnRead?: boolean;
}

export interface MockTransportHandle {
	transport: TransportApi;
	releaseMeta: () => void;
	releaseReads: () => void;
	getEpoch: () => number;
	lastStartRequest: () => Record<string, unknown> | null;
	cancelledHandles: () => number[];
}

export function createTransportMock(options: MockTransportOptions = {}): MockTransportHandle {
	let nextHandle = 1;
	let epoch = 0;
	const handles = new Map<number, {chunks: string[]; index: number}>();
	const cancelled = new Set<number>();
	const pendingMetaRejects = new Map<number, (error: string) => void>();
	const pendingReadRejects = new Map<number, (error: string) => void>();
	let lastStart: Record<string, unknown> | null = null;

	let releaseMeta = () => {};
	const metaGate = new Promise<void>(resolve => {
		releaseMeta = resolve;
	});

	const transport: TransportApi = {
		start: (json: string) => {
			const req = JSON.parse(json) as Record<string, unknown>;
			lastStart = req;
			if (options.startError) throw options.startError;
			const handle = nextHandle++;
			handles.set(handle, {chunks: options.chunks ?? [], index: 0});
			return JSON.stringify({handle, epoch});
		},
		meta: (handle: number) => {
			if (cancelled.has(handle)) {
				return Promise.reject('transport: cancelled');
			}
			if (!handles.has(handle)) {
				return Promise.reject('transport: unknown handle');
			}
			if (options.metaError) {
				return Promise.reject(options.metaError);
			}
			const meta = options.metaResponse ?? {
				status: 200,
				status_text: 'OK',
				headers: [['content-type', 'text/plain']] as [string, string][],
			};
			if (options.deferMeta) {
				return new Promise<string>((resolve, reject) => {
					pendingMetaRejects.set(handle, reject);
					metaGate.then(() => {
						pendingMetaRejects.delete(handle);
						if (cancelled.has(handle)) {
							reject('transport: cancelled');
						} else {
							resolve(JSON.stringify(meta));
						}
					});
				});
			}
			return Promise.resolve(JSON.stringify(meta));
		},
		read: (handle: number, _maxBytes: number) => {
			if (cancelled.has(handle)) return Promise.reject('transport: cancelled');
			const entry = handles.get(handle);
			if (!entry) return Promise.reject('transport: unknown handle');
			if (options.readError) return Promise.reject(options.readError);
			if (options.deferReads && entry.index > 0) {
				return new Promise<string>((_resolve, reject) => {
					pendingReadRejects.set(handle, reject);
				});
			}
			if (entry.index >= entry.chunks.length) {
				handles.delete(handle);
				return Promise.resolve(JSON.stringify({done: true}));
			}
			const data = entry.chunks[entry.index++];
			if (options.clearOnRead) transport.clear();
			return Promise.resolve(JSON.stringify({done: false, data}));
		},
		cancel: (handle: number) => {
			cancelled.add(handle);
			handles.delete(handle);
			const metaReject = pendingMetaRejects.get(handle);
			if (metaReject) {
				pendingMetaRejects.delete(handle);
				metaReject('transport: cancelled');
			}
			const readReject = pendingReadRejects.get(handle);
			if (readReject) {
				pendingReadRejects.delete(handle);
				readReject('transport: cancelled');
			}
		},
		clear: () => {
			epoch++;
			for (const [handle, reject] of pendingMetaRejects) {
				reject('transport: session cleared');
				cancelled.add(handle);
			}
			pendingMetaRejects.clear();
			for (const [handle, reject] of pendingReadRejects) {
				reject('transport: session cleared');
				cancelled.add(handle);
			}
			pendingReadRejects.clear();
			handles.clear();
			cancelled.clear();
			return epoch;
		},
		epoch: () => epoch,
	};

	return {
		transport,
		releaseMeta: () => releaseMeta(),
		releaseReads: () => {},
		getEpoch: () => epoch,
		lastStartRequest: () => lastStart,
		cancelledHandles: () => [...cancelled],
	};
}
