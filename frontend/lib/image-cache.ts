import {sessionEpoch} from '../../legacy/utils/inflight';

const MAX_BYTES = 24 * 1024 * 1024;
const MAX_AGE_MS = 60 * 60_000;

let epoch = sessionEpoch();
let bytes = 0;
const blobs = new Map<string, {blob: Blob; until: number}>();

function drop(src: string) {
	bytes -= blobs.get(src)?.blob.size ?? 0;
	blobs.delete(src);
}

function cached(src: string): Blob | undefined {
	if (epoch !== sessionEpoch()) {
		epoch = sessionEpoch();
		blobs.clear();
		bytes = 0;
	}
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

/** A picture of the server. A native app has no HTTP cache, so this keeps the last ones for the session, as long as the server lets a browser keep them. */
export async function imageBlob(src: string, signal: AbortSignal): Promise<Blob> {
	const hit = cached(src);
	if (hit) return hit;
	const response = await fetch(src, {signal});
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	const session = sessionEpoch();
	const blob = await response.blob();
	if (session !== sessionEpoch() || blob.size > MAX_BYTES / 4 || /no-store/.test(response.headers.get('cache-control') ?? '')) return blob;
	cached(src);
	drop(src);
	blobs.set(src, {blob, until: Date.now() + MAX_AGE_MS});
	bytes += blob.size;
	while (bytes > MAX_BYTES) drop(blobs.keys().next().value!);
	return blob;
}
