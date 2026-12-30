import {nativeModule} from 'nsh';
import {isLocalMcpUrl as isLocalUrl} from '../../legacy/utils/localMcp';

export interface TransportApi {
	start(requestJson: string): string;
	meta(handle: number): Promise<string>;
	read(handle: number, maxBytes: number): Promise<string>;
	cancel(handle: number): void;
	clear(): number;
	epoch(): number;
}

interface StartResult {
	handle: number;
	epoch: number;
}

interface MetaResult {
	status: number;
	status_text: string;
	headers: [string, string][];
}

interface ReadResult {
	done: boolean;
	data?: string;
}

const READ_CHUNK_BYTES = 256 * 1024;
const ENCODE_PART_BYTES = 384 * 1024;
const ENCODE_CALL_BYTES = 8 * 1024;
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

let mock: TransportApi | null = null;

export function setTransportMock(transport: TransportApi | null): void {
	mock = transport;
}

function resolveTransport(override?: TransportApi): TransportApi {
	if (override) return override;
	if (mock) return mock;
	try {
		return nativeModule<{Transport: TransportApi}>('oxide-host').Transport;
	} catch (error) {
		throw new Error(
			`host-transport: native module unavailable: ${error instanceof Error ? error.message : String(error)}`
		);
	}
}

function abortError(): Error {
	return Object.assign(new Error('host-transport: aborted'), {name: 'AbortError'});
}

/** In parts, with a pause after each, so that a large upload does not stop the screen. The length of a part divides by three, or its base64 would end in padding. */
async function base64Encode(data: Uint8Array | Blob, check: () => void): Promise<string> {
	const parts: string[] = [];
	const length = data instanceof Blob ? data.size : data.length;
	for (let at = 0; at < length; at += ENCODE_PART_BYTES) {
		if (at) await new Promise(done => setTimeout(done));
		check();
		const end = at + ENCODE_PART_BYTES;
		const part = data instanceof Blob ? new Uint8Array(await data.slice(at, end).arrayBuffer()) : data.subarray(at, end);
		check();
		let binary = '';
		for (let i = 0; i < part.length; i += ENCODE_CALL_BYTES) binary += String.fromCharCode(...part.subarray(i, i + ENCODE_CALL_BYTES));
		parts.push(btoa(binary));
	}
	check();
	return parts.join('');
}

function base64Decode(b64: string): Uint8Array {
	const binary = atob(b64);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

function escapeMultipartName(value: string): string {
	return value.replace(/["\\\r\n]/g, '_');
}

interface EncodedBody {
	data: string | null;
	contentType: string | null;
}

async function encodeBody(
	body: BodyInit | null | undefined,
	method: string,
	headers: Headers,
	check: () => void
): Promise<EncodedBody> {
	if (body == null) return {data: null, contentType: null};
	if (typeof body === 'string') {
		return {data: await base64Encode(new TextEncoder().encode(body), check), contentType: 'text/plain;charset=UTF-8'};
	}
	if (body instanceof URLSearchParams) {
		return {
			data: await base64Encode(new TextEncoder().encode(body.toString()), check),
			contentType: 'application/x-www-form-urlencoded;charset=UTF-8',
		};
	}
	if (body instanceof FormData) {
		try {
			const request = new Request('http://localhost/', {method, headers, body});
			const buffer = await request.arrayBuffer();
			return {
				data: await base64Encode(new Uint8Array(buffer), check),
				contentType: request.headers.get('Content-Type'),
			};
		} catch {
			check();
			return encodeMultipartManually(body, check);
		}
	}
	if (body instanceof Blob) {
		return {
			data: await base64Encode(body, check),
			contentType: body.type || 'application/octet-stream',
		};
	}
	if (body instanceof ArrayBuffer) {
		return {data: await base64Encode(new Uint8Array(body), check), contentType: null};
	}
	if (ArrayBuffer.isView(body)) {
		return {
			data: await base64Encode(new Uint8Array(body.buffer, body.byteOffset, body.byteLength), check),
			contentType: null,
		};
	}
	throw new Error('host-transport: unsupported body type');
}

async function encodeMultipartManually(body: FormData, check: () => void): Promise<EncodedBody> {
	const boundary = `----oxidechat${Math.random().toString(36).slice(2)}`;
	const encoder = new TextEncoder();
	const parts: Uint8Array[] = [];
	for (const [name, value] of body.entries()) {
		check();
		parts.push(encoder.encode(`--${boundary}\r\n`));
		if (value instanceof Blob) {
			const filename = escapeMultipartName(value instanceof File ? value.name : 'file');
			const safeName = escapeMultipartName(name);
			parts.push(
				encoder.encode(
					`Content-Disposition: form-data; name="${safeName}"; filename="${filename}"\r\nContent-Type: ${value.type || 'application/octet-stream'}\r\n\r\n`
				)
			);
			parts.push(new Uint8Array(await value.arrayBuffer()));
			parts.push(encoder.encode('\r\n'));
		} else {
			const safeName = escapeMultipartName(name);
			parts.push(encoder.encode(`Content-Disposition: form-data; name="${safeName}"\r\n\r\n${value}\r\n`));
		}
	}
	parts.push(encoder.encode(`--${boundary}--\r\n`));
	const total = parts.reduce((n, p) => n + p.length, 0);
	const merged = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		merged.set(part, offset);
		offset += part.length;
	}
	return {
		data: await base64Encode(merged, check),
		contentType: `multipart/form-data; boundary=${boundary}`,
	};
}

export function createHostTransport(
	origin: string,
	fallback: typeof fetch,
	transportOverride?: TransportApi,
	allowLocal: (url: URL) => Promise<boolean> = async () => true
): {fetch: typeof fetch; clear: () => void} {
	const transport = resolveTransport(transportOverride);

	async function hostFetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
		const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;

		if (url.startsWith('data:') || url.startsWith('blob:')) {
			return fallback(input, init);
		}

		const method = (
			init.method ??
			(typeof input === 'object' && 'method' in input ? input.method : 'GET')
		).toUpperCase();
		const headers = new Headers(
			init.headers ?? (typeof input === 'object' && 'headers' in input ? input.headers : undefined)
		);
		const body = init.body ?? (typeof input === 'object' && 'body' in input ? input.body : null);
		const signal =
			init.signal ?? (typeof input === 'object' && 'signal' in input ? input.signal : null);
		const credentials =
			init.credentials ??
			(typeof input === 'object' && 'credentials' in input ? input.credentials : undefined);

		let resolved: URL;
		try {
			resolved = new URL(url, origin);
		} catch {
			throw new Error('host-transport: invalid URL');
		}
		const session = transport.epoch();
		const check = () => {
			if (signal?.aborted) throw abortError();
			if (transport.epoch() !== session) throw new Error('host-transport: session cleared');
		};
		check();
		if (resolved.origin !== origin && isLocalUrl(resolved.href)) {
			if (!(await allowLocal(resolved))) throw new Error('host-transport: local address not allowed');
			check();
		}
		const encoded = await encodeBody(body, method, headers, check);
		if (encoded.contentType && !headers.has('Content-Type')) {
			headers.set('Content-Type', encoded.contentType);
		}

		const headerPairs: [string, string][] = [];
		headers.forEach((value, name) => headerPairs.push([name, value]));

		check();
		let startResult: StartResult;
		try {
			const raw = transport.start(
				JSON.stringify({
					url: resolved.href,
					method,
					headers: headerPairs,
					body: encoded.data,
					credentials,
				})
			);
			startResult = JSON.parse(raw) as StartResult;
		} catch (error) {
			throw new Error(typeof error === 'string' ? error : 'host-transport: start failed');
		}

		const {handle, epoch} = startResult;
		let cancelled = false;
		let cleanedUp = false;

		const cleanup = () => {
			if (cleanedUp) return;
			cleanedUp = true;
			signal?.removeEventListener('abort', onAbort);
			try {
				transport.cancel(handle);
			} catch {}
		};

		const onAbort = () => {
			cancelled = true;
			cleanup();
		};
		if (signal) {
			if (signal.aborted) onAbort();
			else signal.addEventListener('abort', onAbort, {once: true});
		}

		let meta: MetaResult;
		try {
			const raw = await transport.meta(handle);
			meta = JSON.parse(raw) as MetaResult;
		} catch (error) {
			cleanup();
			if (signal?.aborted) throw abortError();
			throw new Error(typeof error === 'string' ? error : 'host-transport: request failed');
		}

		if (cancelled || epoch !== session || transport.epoch() !== epoch) {
			cleanup();
			if (cancelled) throw abortError();
			throw new Error('host-transport: session cleared');
		}

		const responseHeaders = new Headers();
		for (const [name, value] of meta.headers) responseHeaders.append(name, value);

		const nullBody = NULL_BODY_STATUSES.has(meta.status) || method === 'HEAD';

		if (nullBody) {
			cleanup();
			return new Response(null, {
				status: meta.status,
				statusText: meta.status_text,
				headers: responseHeaders,
			});
		}

		const stream = new ReadableStream<Uint8Array>({
			async pull(controller) {
				if (cancelled) {
					controller.error(abortError());
					return;
				}
				try {
					const raw = await transport.read(handle, READ_CHUNK_BYTES);
					if (cancelled || transport.epoch() !== epoch) {
						cleanup();
						controller.error(cancelled ? abortError() : new Error('host-transport: session cleared'));
						return;
					}
					const result = JSON.parse(raw) as ReadResult;
					if (result.done) {
						controller.close();
						cleanedUp = true;
						signal?.removeEventListener('abort', onAbort);
						return;
					}
					if (result.data) {
						controller.enqueue(base64Decode(result.data));
					}
				} catch (error) {
					cleanup();
					controller.error(signal?.aborted ? abortError() : new Error(typeof error === 'string' ? error : 'host-transport: read failed'));
				}
			},
			cancel() {
				cancelled = true;
				cleanup();
			},
		}, {highWaterMark: 0});

		return new Response(stream, {
			status: meta.status,
			statusText: meta.status_text,
			headers: responseHeaders,
		});
	}

	function clear(): void {
		transport.clear();
	}

	return {fetch: hostFetch, clear};
}
