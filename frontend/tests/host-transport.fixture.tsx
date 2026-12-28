import {host, mount, signal, Text, View} from 'nsh';
import {createHostTransport, setTransportMock} from '../lib/host-transport';
import {createTransportMock, type MockTransportOptions} from './host-transport-mock';

const status = signal('idle');
const result = signal('');
const lastCredentials = signal('none');
const cancelledCount = signal('0');

const fallbackCalls: string[] = [];
const fallback = (async (input: any) => {
	fallbackCalls.push(String(input?.url ?? input));
	return new Response('fallback', {status: 200});
}) as typeof fetch;

const mockOptions = (host.params ?? {}) as MockTransportOptions;
const mock = createTransportMock(mockOptions);
setTransportMock(mock.transport);

const transport = createHostTransport('https://chat.example.com', fallback);

async function doFetch(url: string, init?: RequestInit) {
	status.set('fetching');
	try {
		const response = await transport.fetch(url, init);
		const text = await response.text();
		result.set(`${response.status}:${text}`);
		status.set('ok');
	} catch (error) {
		result.set(error instanceof Error ? error.message : String(error));
		status.set('error');
	}
	refreshMockState();
}

async function doFetchStream(url: string) {
	status.set('fetching');
	try {
		const response = await transport.fetch(url);
		const reader = response.body?.getReader();
		if (!reader) {
			result.set('no-body');
			status.set('error');
			return;
		}
		const chunks: string[] = [];
		while (true) {
			const {done, value} = await reader.read();
			if (done) break;
			chunks.push(new TextDecoder().decode(value));
		}
		result.set(chunks.join(''));
		status.set('ok');
	} catch (error) {
		result.set(error instanceof Error ? error.message : String(error));
		status.set('error');
	}
	refreshMockState();
}

async function doFetchAbort(url: string) {
	status.set('fetching');
	const controller = new AbortController();
	try {
		const response = await transport.fetch(url, {signal: controller.signal});
		const reader = response.body?.getReader();
		if (!reader) {
			result.set('no-body');
			status.set('error');
			return;
		}
		await reader.read();
		controller.abort();
		try {
			await reader.read();
			result.set('not-aborted');
		} catch {
			result.set('aborted');
		}
		status.set('ok');
	} catch (error) {
		result.set(error instanceof Error ? error.message : String(error));
		status.set('error');
	}
	refreshMockState();
}

function doClear() {
	transport.clear();
	status.set('cleared');
	refreshMockState();
}

function refreshMockState() {
	const req = mock.lastStartRequest();
	lastCredentials.set(req?.credentials != null ? String(req.credentials) : 'none');
	cancelledCount.set(String(mock.cancelledHandles().length));
}

function fallbackCount() {
	return fallbackCalls.length;
}

mount(() => (
	<View>
		<Text testID="fetch" onPress={() => void doFetch('https://chat.example.com/api/v1/base')}>
			Fetch
		</Text>
		<Text testID="fetch-omit" onPress={() => void doFetch('https://chat.example.com/api/v1/base', {credentials: 'omit'})}>
			Fetch omit
		</Text>
		<Text testID="fetch-data" onPress={() => void doFetch('data:text/plain,hello')}>
			Fetch data
		</Text>
		<Text testID="fetch-blob" onPress={() => void doFetch('blob:https://chat.example.com/abc')}>
			Fetch blob
		</Text>
		<Text testID="fetch-stream" onPress={() => void doFetchStream('https://chat.example.com/api/v1/stream')}>
			Fetch stream
		</Text>
		<Text testID="fetch-abort" onPress={() => void doFetchAbort('https://chat.example.com/api/v1/stream')}>
			Fetch abort
		</Text>
		<Text testID="fetch-204" onPress={() => void doFetch('https://chat.example.com/api/v1/empty')}>
			Fetch 204
		</Text>
		<Text testID="clear" onPress={doClear}>
			Clear
		</Text>
		<Text testID="fallback-count" onPress={() => result.set(String(fallbackCount()))}>
			Fallback count
		</Text>
		<Text testID="status">{status()}</Text>
		<Text testID="result">{result()}</Text>
		<Text testID="last-credentials">{lastCredentials()}</Text>
		<Text testID="cancelled-count">{cancelledCount()}</Text>
	</View>
));
