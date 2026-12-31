import {check, test} from './report.ts';
import {api} from './session.ts';

interface Model {
	model_id: string;
	display_name: string | null;
	provider?: {name: string};
}

const PROMPT = 'Count from 1 to 60 in words, one number per line. Write nothing else.';

export async function loadModels(select: HTMLSelectElement): Promise<void> {
	const [models, preferences] = await Promise.all([api('/api/v1/models?size=100&type=chat'), api('/api/v1/users/@me/preferences')]);
	check(models.ok, `Models could not be loaded (${models.status})`);
	const {items} = (await models.json()) as {items: Model[]};
	const preferred = preferences.ok ? ((await preferences.json()) as {effective_default_model_key: string | null}).effective_default_model_key : null;
	select.replaceChildren(...items.map(model => new Option([model.display_name ?? model.model_id, model.provider?.name].filter(Boolean).join(' · '), model.model_id)));
	if (preferred && items.some(model => model.model_id === preferred)) select.value = preferred;
}

export function stream(model: string, output: HTMLElement): Promise<void> {
	return test('stream', async () => {
		check(model, 'Sign in and choose a model first');
		output.textContent = '';
		const created = await api('/api/v1/chats', {method: 'POST', body: JSON.stringify({is_temporary: true})});
		check(created.ok, `The chat could not be created (${created.status})`);
		const chat = (await created.json()) as {id: string};
		try {
			const start = performance.now();
			const response = await api(`/api/v1/chats/${chat.id}/stream`, {method: 'POST', body: JSON.stringify({content: PROMPT, model_key: model})});
			check(response.ok && response.body, `The stream could not start (${response.status})`);
			const arrivals: number[] = [];
			const decoder = new TextDecoder();
			const reader = response.body.getReader();
			let buffer = '';
			let finished = false;
			while (true) {
				const {done, value} = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, {stream: true});
				const lines = buffer.split('\n');
				buffer = lines.pop() ?? '';
				for (const line of lines) {
					if (!line.startsWith('data: ')) continue;
					const event = JSON.parse(line.slice(6)) as {type: string; content?: string; message?: unknown};
					if (event.type === 'text_delta') {
						arrivals.push(performance.now() - start);
						output.textContent += event.content ?? '';
					}
					if (event.type === 'error') throw new Error(JSON.stringify(event));
					if (event.type === 'done') finished = true;
				}
			}
			const first = Math.round(arrivals[0] ?? 0);
			const last = Math.round(arrivals.at(-1) ?? 0);
			const moments = new Set(arrivals.map(time => Math.round(time / 20))).size;
			check(finished, 'The stream ended without a done event');
			check(moments > 1, {problem: 'All text arrived at once, so something buffered the answer', deltas: arrivals.length, first});
			return {deltas: arrivals.length, separateMoments: moments, firstMs: first, lastMs: last};
		} finally {
			await api(`/api/v1/chats/${chat.id}`, {method: 'DELETE'});
		}
	});
}
