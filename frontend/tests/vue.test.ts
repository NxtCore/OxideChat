import {computed as memo, effect, signal} from 'nsh';
import {expect, test} from 'nsh/test';

const tick = () => new Promise(resolve => setTimeout(resolve, 5));

test('signal made inside a memo', async () => {
	let inner: any;
	const outer = signal(0);
	const value = memo(() => {
		outer();
		inner ??= signal(1);
		return inner();
	});
	const seen: number[] = [];
	effect(() => void seen.push(value()));
	outer.set(1);
	await tick();
	inner.set(2);
	await tick();
	expect(value()).toBe(2);
	expect(seen).toEqual([1, 2]);
});

import {computed, reactive, ref, toRaw, watch} from '../lib/vue';
import {shownDate, storedDate} from '../ui/html';
test('getter over nested keys', async () => {
	const state: any = reactive({base: null, i18n: {}, failed: {}});
	const ready = computed(() => {
		if (!state.base) return Object.keys(state.i18n).length > 0;
		const lang = state.base.language === 'de' ? 'de' : 'en';
		return Boolean(state.i18n[lang] || state.failed[lang]);
	});
	const seen: boolean[] = [];
	effect(() => void seen.push(ready.value));
	state.base = {language: 'en'};
	await tick();
	state.i18n.en = {a: 1};
	await tick();
	expect(ready.value).toBe(true);
	expect(seen).toEqual([false, true]);
});

test('a computed is current and evaluated once while a write waits', async () => {
	const count = ref(1);
	let runs = 0;
	const double = computed(() => (runs++, count.value * 2));
	expect(double.value).toBe(2);
	count.value = 2;
	runs = 0;
	expect([double.value, double.value, double.value]).toEqual([4, 4, 4]);
	expect(runs).toBe(1);
	await tick();
	expect(double.value).toBe(4);
});

test('a Set in a ref can be copied, changed and put back', async () => {
	const open = ref(new Set<string>());
	const seen: boolean[] = [];
	effect(() => void seen.push(open.value.has('a')));
	const next = new Set(open.value);
	next.add('a');
	open.value = next;
	await tick();
	expect(seen).toEqual([false, true]);
	expect([...open.value]).toEqual(['a']);
});

test('typed dates are stored as the browser stores them', () => {
	expect(storedDate('1/2/2027', false)).toBe('2027-01-02');
	expect(storedDate('01/02/2027, 12:05 AM', true)).toBe('2027-01-02T00:05');
	expect(storedDate('01/02/2027, 01:05:09 PM', true)).toBe('2027-01-02T13:05:09');
	expect([storedDate('01/02/20', false), storedDate('01/02/2027', true), storedDate('13/02/2027', false)]).toEqual([null, null, null]);
	expect(shownDate('2027-01-02T13:05')).toBe('01/02/2027, 01:05 PM');
});

test('a computed object keeps its identity from before the flush to after it', async () => {
	const query = ref('');
	const search = computed(() => ({q: query.value}));
	query.value = 'a';
	const before = search.value;
	await tick();
	expect(search.value === before).toBe(true);
	query.value = 'b';
	expect(search.value === before).toBe(false);
	expect(search.value.q).toBe('b');
});

test('a watch over several sources sees a change inside a reactive object', async () => {
	const page = ref(1);
	const filters = reactive({state: 'all'});
	const seen: string[] = [];
	watch([page, filters], () => void seen.push(filters.state));
	filters.state = 'resolved';
	await tick();
	expect(seen).toEqual(['resolved']);
});

test('an array finds an item that it holds as a proxy', () => {
	const item = reactive({id: 1});
	const held = reactive({items: [] as any[]});
	held.items = [item];
	expect(held.items.indexOf(item)).toBe(0);
	expect(held.items.includes(toRaw(item))).toBe(false);
});

test('all message rows share the last assistant lookup', async () => {
	const {useChatStore} = await import('../stores/chatStore');
	const chat = useChatStore();
	let reads = 0;
	chat.messages = Array.from({length: 400}, (_, i) => ({
		id: String(i),
		get role() {
			reads++;
			return i === 398 ? 'assistant' : 'user';
		},
	})) as typeof chat.messages;
	await tick();
	reads = 0;
	const rows = chat.messages.map(message => computed(() => chat.lastAssistantId === message.id));
	expect(rows.filter(row => row.value)).toHaveLength(1);
	expect(rows[398].value).toBe(true);
	expect(reads).toBeLessThan(5);
	chat.messages.pop();
	chat.messages.pop();
	await tick();
	expect(rows[398].value).toBe(false);
});

test('subagent cards share one run count and follow changes to the history', async () => {
	const {useChatStore} = await import('../stores/chatStore');
	const chat = useChatStore();
	const result = {type: 'agent_result', agent_id: 'a', agent: 'agent', status: 'done', result: ''} as const;
	chat.messages = Array.from({length: 400}, () => ({content_parts: [result]})) as typeof chat.messages;
	await tick();
	const counts = chat.subagentRunCounts;
	expect(counts.get('a')).toBe(400);
	expect(chat.subagentRunCounts).toBe(counts);
	chat.messages[0]!.content_parts!.pop();
	await tick();
	expect(chat.subagentRunCounts.get('a')).toBe(399);
	chat.subagents = [{id: 'a', status: 'running', model_id: 'first'}] as typeof chat.subagents;
	await tick();
	expect(chat.subagentStatus('a')).toBe('running');
	expect(chat.subagentModelId('a')).toBe('first');
	chat.subagents = [];
	await tick();
	expect(chat.subagentModelId('a')).toBeNull();
});

test('local dates reject invalid calendar days and times', () => {
	for (const date of ['02/29/2035', '00/05/2035', '05/00/2035', '04/31/2035', '12/31/0000']) expect(storedDate(date, false)).toBeNull();
	for (const time of ['00:15 PM', '13:15 AM', '24:00', '11:60', '11:15:60']) expect(storedDate('12/31/2035, ' + time, true)).toBeNull();
	expect(storedDate('29.02.2036, 21:05', true, 'de')).toBe('2036-02-29T21:05');
	expect(storedDate('31/12/2035, 09:00', true, 'de')).toBe('2035-12-31T09:00');
	expect(shownDate('2035-12-31T09:00', 'de')).toBe('31.12.2035, 09:00');
});
