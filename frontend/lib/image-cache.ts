import {sessionAbortController, sessionEpoch} from '../../legacy/utils/inflight';

const MAX_BYTES = 24 * 1024 * 1024;
const MAX_AGE_MS = 60 * 60_000;

let epoch = sessionEpoch();
let bytes = 0;
const blobs = new Map<string, {blob: Blob; until: number}>();

function drop(src: string) {
	bytes -= blobs.get(src)?.blob.size ?? 0;
	blobs.delete(src);
}

export function clearImageCache() {
	epoch = sessionEpoch();
	blobs.clear();
	bytes = 0;
}

function cached(src: string): Blob | undefined {
	if (epoch !== sessionEpoch()) clearImageCache();
	const hit = blobs.get(src);
	if (!hit) return undefined;
	blobs.delete(src);
	if (hit.until > Date.now()) {
		blobs.set(src, hit);
		return hit.blob;
	}
	bytes -= hit.blob.size;
	return undefined;
}

interface Download {
	controller: AbortController;
	result: Promise<Blob>;
	users: number;
}

const pending = new Map<string, Download>();

function aborted() {
	return Object.assign(new Error('Aborted'), {name: 'AbortError'});
}

async function download(src: string, signal: AbortSignal, session: number) {
	const response = await fetch(src, {signal});
	if (signal.aborted || session !== sessionEpoch()) throw aborted();
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	const blob = await response.blob();
	if (signal.aborted || session !== sessionEpoch()) throw aborted();
	if (blob.size > MAX_BYTES / 4 || /no-store/.test(response.headers.get('cache-control') ?? '')) return blob;
	drop(src);
	blobs.set(src, {blob, until: Date.now() + MAX_AGE_MS});
	bytes += blob.size;
	while (bytes > MAX_BYTES) drop(blobs.keys().next().value!);
	return blob;
}

function sharedDownload(src: string): Download {
	const current = pending.get(src);
	if (current && !current.controller.signal.aborted) return current;
	const controller = sessionAbortController();
	const result = download(src, controller.signal, sessionEpoch());
	const entry = {controller, result, users: 0};
	pending.set(src, entry);
	controller.signal.addEventListener('abort', () => {
		if (pending.get(src) === entry) pending.delete(src);
	}, {once: true});
	return entry;
}

/** A picture of the server. A native app has no HTTP cache, so this keeps the last ones for the session, as long as the server lets a browser keep them. */
export async function imageBlob(src: string, signal: AbortSignal): Promise<Blob> {
	if (signal.aborted) throw aborted();
	const hit = cached(src);
	if (hit) return hit;
	const entry = sharedDownload(src);
	entry.users++;
	const shared = entry.controller.signal;
	return new Promise<Blob>((resolve, reject) => {
		let done = false;
		const finish = () => {
			if (done) return false;
			done = true;
			signal.removeEventListener('abort', cancel);
			shared.removeEventListener('abort', cancel);
			if (--entry.users === 0) entry.controller.abort();
			return true;
		};
		const cancel = () => {
			if (finish()) reject(aborted());
		};
		signal.addEventListener('abort', cancel, {once: true});
		shared.addEventListener('abort', cancel, {once: true});
		entry.result.then(
			blob => {
				if (finish()) resolve(blob);
			},
			error => {
				if (finish()) reject(error);
			}
		);
	});
}
