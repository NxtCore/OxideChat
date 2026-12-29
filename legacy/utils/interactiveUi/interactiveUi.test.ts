import {describe, expect, test} from 'bun:test';
import {readdirSync, readFileSync} from 'node:fs';
import {
	buildCsv,
	collectInitialState,
	evaluateExpression,
	evaluateStateUpdates,
	hasInteractiveUi,
	interactiveUiToMarkdown,
	layoutDiagram,
	parseInteractiveUi,
	splitInteractiveSegments,
	buildUiPrompt,
	quizQuestion,
	slugifyFilename,
	UI_COMPONENTS,
	uiPacks,
} from './index';
import {niceRangeTicks} from '../chartScale';

describe('interactiveUi sandbox', () => {
	test('evaluates arithmetic, comparisons, conditionals, and pure helpers', () => {
		const state = {amount: 300000, rate: 6, years: 30, name: 'Alice'};
		expect(evaluateExpression('amount * 2', state)).toEqual({ok: true, value: 600000});
		expect(evaluateExpression('round(amount * (rate / 1200) / (1 - pow(1 + rate / 1200, -years * 12)), 2)', state)).toEqual({
			ok: true,
			value: 1798.65,
		});
		expect(evaluateExpression('years >= 30 ? "long" : "short"', state)).toEqual({ok: true, value: 'long'});
		expect(evaluateExpression('`Hello ${upper(name)}!`', state)).toEqual({ok: true, value: 'Hello ALICE!'});
		expect(evaluateExpression('sum([10, 20, 30])', state)).toEqual({ok: true, value: 60});
		expect(evaluateExpression('avg([10, 20, 30])', state)).toEqual({ok: true, value: 20});
		expect(evaluateExpression('[{label: "A", value: amount}, {label: "B", value: years}]', state)).toEqual({
			ok: true,
			value: [
				{label: 'A', value: 300000},
				{label: 'B', value: 30},
			],
		});
	});

	test('blocks prototype pollution, global access, and code execution attacks', () => {
		const state = {x: 1, obj: {a: 2}, arr: [1, 2, 3]};
		expect(evaluateExpression('fetch("https://evil.example")', state).ok).toBe(false);
		expect(evaluateExpression('window.location', state)).toEqual({ok: true, value: undefined});
		expect(evaluateExpression('document.cookie', state)).toEqual({ok: true, value: undefined});
		expect(evaluateExpression('globalThis', state)).toEqual({ok: true, value: undefined});
		expect(evaluateExpression('obj.__proto__', state)).toEqual({ok: true, value: undefined});
		expect(evaluateExpression('obj.constructor', state)).toEqual({ok: true, value: undefined});
		expect(evaluateExpression('arr.constructor.constructor("return 1")()', state).ok).toBe(false);
		expect(evaluateExpression('eval("1+1")', state).ok).toBe(false);
		expect(evaluateExpression('Function("return 1")()', state).ok).toBe(false);
		expect(evaluateExpression('({__proto__: {polluted: true}})', state)).toEqual({ok: true, value: {}});
		expect(({} as any).polluted).toBeUndefined();
	});

	test('evaluates local state updates safely and rejects blocked targets', () => {
		const patch = evaluateStateUpdates('count = count + 1; doubled = count * 2; __proto__ = 1; constructor = 2', {count: 3});
		expect(patch).toEqual({count: 4, doubled: 8});
	});
});

describe('interactiveUi parser and streaming', () => {
	test('ignores tags inside fenced code blocks', () => {
		const md = 'Example:\n\n```jsx\n<Card title="Demo"><Slider bind="x" /></Card>\n```\n\nDone.';
		expect(hasInteractiveUi(md)).toBe(false);
		expect(splitInteractiveSegments(md, false)).toEqual([{type: 'markdown', content: md, index: 0}]);
	});

	test('keeps less-than operators and quoted tags in text expressions', () => {
		const source = '<Text>{n < 5 ? "low" : "high"} {n<=max ? "<ok>" : "no"}</Text>';
		expect(interactiveUiToMarkdown(source, {n: 3, max: 3})).toBe('low <ok>');
		expect(interactiveUiToMarkdown(source, {n: 6, max: 3})).toBe('high no');
		const partial = parseInteractiveUi('<Text>Check {n<max', true);
		expect(partial.complete).toBe(false);
		expect(partial.nodes[0]).toMatchObject({children: [{kind: 'text', text: 'Check '}]});
		expect(parseInteractiveUi(source, true)).toEqual(parseInteractiveUi(source));
	});

	test('splits mixed markdown and interactive UI cleanly', () => {
		const md = [
			'Here is a calculator:',
			'',
			'<State amount={100} tip={15} />',
			'<Card title="Tip">',
			'  <Slider bind="tip" label="Tip" min={0} max={30} />',
			'  <Metric label="Total" value={round(amount * (1 + tip / 100), 2)} />',
			'</Card>',
			'',
			'Hope that helps!',
		].join('\n');

		const segments = splitInteractiveSegments(md, false);
		expect(segments.length).toBe(3);
		expect(segments[0]?.type).toBe('markdown');
		expect(segments[1]?.type).toBe('ui');
		expect(segments[2]?.type).toBe('markdown');
		if (segments[1]?.type === 'ui') {
			expect(segments[1].complete).toBe(true);
			expect(collectInitialState(segments[1].nodes)).toEqual({amount: 100, tip: 15});
		}
	});

	test('drops a tag whose attribute never closes and keeps parsing after it', () => {
		const source = '<Card title="Facts">\nBefore\n<Chart data={[{value: 419 ppm"}]} />\nAfter\n<Badge>Kept</Badge>\n</Card>';
		const {nodes} = parseInteractiveUi(source, false);
		const card = nodes[0];
		expect(card?.kind === 'element' && card.tag).toBe('Card');
		if (card?.kind === 'element') {
			expect(card.children.some(c => c.kind === 'element' && c.tag === 'Chart')).toBe(false);
			expect(card.children.some(c => c.kind === 'element' && c.tag === 'Badge')).toBe(true);
			expect(card.children.some(c => c.kind === 'text' && c.text.includes('After'))).toBe(true);
		}
	});

	test('auto-closes open tags while streaming so components appear progressively', () => {
		const partial = 'Intro\n\n<State x={10} />\n<Card title="Live">\n  <Slider bind="x" label="Value" min={0} max={20} />\n  <Text>Current: {x';
		const segments = splitInteractiveSegments(partial, true);
		expect(segments.length).toBe(2);
		expect(segments[1]?.type).toBe('ui');
		if (segments[1]?.type === 'ui') {
			expect(segments[1].complete).toBe(false);
			const card = segments[1].nodes.find(n => n.kind === 'element' && n.tag === 'Card');
			expect(card?.kind).toBe('element');
			if (card?.kind === 'element') {
				expect(card.children.some(c => c.kind === 'element' && c.tag === 'Slider')).toBe(true);
			}
		}
	});

	test('drops unknown components and unknown props completely', () => {
		const source = `<Card title="Safe" onClick="alert(1)" style="color:red">
			<Script>alert("xss")</Script>
			<EvilWidget secret="leak">Hidden text</EvilWidget>
			<Text variant="muted" dangerouslySetInnerHTML={{__html: "<b>bad</b>"}}>Clean text</Text>
		</Card>`;
		const {nodes} = parseInteractiveUi(source, false);
		expect(nodes.length).toBe(1);
		const card = nodes[0]!;
		expect(card.kind).toBe('element');
		if (card.kind === 'element') {
			expect(Object.keys(card.props)).toEqual(['title']);
			const elementChildren = card.children.filter(c => c.kind === 'element');
			expect(elementChildren.length).toBe(1);
			const textEl = elementChildren[0]!;
			if (textEl.kind === 'element') {
				expect(textEl.tag).toBe('Text');
				expect(Object.keys(textEl.props)).toEqual(['variant']);
			}
		}
	});
});

describe('interactiveUiToMarkdown', () => {
	test('converts interactive blocks into readable markdown reflecting saved state', () => {
		const source = [
			'Summary:',
			'',
			'<State count={1} enabled={false} />',
			'<Card title="Controls">',
			'  <Slider bind="count" label="Count" min={1} max={10} />',
			'  <Checkbox bind="enabled" label="Active" />',
			'  <Metric label="Double" value={count * 2} />',
			'  <Table columns={["Item", "Qty"]} rows={[["Apples", count]]} />',
			'  <Button label="Confirm" action="confirm" />',
			'</Card>',
		].join('\n');

		const md = interactiveUiToMarkdown(source, {count: 5, enabled: true});
		expect(md).toContain('### Controls');
		expect(md).toContain('- **Count**: 5');
		expect(md).toContain('- [x] Active');
		expect(md).toContain('- **Double**: 10');
		expect(md).toContain('| Item | Qty |');
		expect(md).toContain('| Apples | 5 |');
		expect(md).toContain('[Confirm]');
		expect(md).not.toContain('<Card');
		expect(md).not.toContain('<Slider');
	});
});

describe('component registry', () => {
	test('every component the model can write has a view, except the ones a parent draws', () => {
		const views = new Set(readdirSync(new URL('../../../frontend/components/chat/interactive/ui/', import.meta.url)).map(file => file.replace(/\.tsx$/, '')));
		const drawnByParent = new Set(['State', 'Tab', 'Step']);
		for (const def of UI_COMPONENTS) {
			expect(views.has(def.name) || drawnByParent.has(def.name)).toBe(true);
		}
		for (const view of views) {
			expect(UI_COMPONENTS.some(def => def.name === view)).toBe(true);
		}
	});

	test('the generated system prompts match the registry (run `bun run interactive-ui:prompt`)', () => {
		const dir = new URL('../../../src/types/chat/interactive_ui_prompts/', import.meta.url);
		expect(readdirSync(dir).sort()).toEqual(
			uiPacks()
				.map(pack => `${pack}.md`)
				.sort()
		);
		for (const pack of uiPacks()) {
			expect(readFileSync(new URL(`${pack}.md`, dir), 'utf8')).toBe(`${buildUiPrompt(pack)}\n`);
		}
	});
});

describe('chartScale and csv helpers', () => {
	test('niceRangeTicks handles positive, negative, zero-crossing and flat ranges', () => {
		expect(niceRangeTicks(0, 100)).toEqual([0, 25, 50, 75, 100]);
		expect(niceRangeTicks(-100, 0)).toEqual([-100, -75, -50, -25, 0]);
		const mixed = niceRangeTicks(-30, 50);
		expect(mixed[0]).toBeLessThanOrEqual(-30);
		expect(mixed.at(-1)).toBeGreaterThanOrEqual(50);
		expect(mixed).toContain(0);
		expect(niceRangeTicks(0, 0)).toEqual([0, 1]);
	});

	test('buildCsv escapes commas, quotes and newlines', () => {
		const csv = buildCsv(
			['Name', 'Note'],
			[
				['Alice', 'hello, world'],
				['Bob', 'said "hi"\ntoday'],
			]
		);
		expect(csv).toBe('Name,Note\r\nAlice,"hello, world"\r\nBob,"said ""hi""\ntoday"');
	});

	test('buildCsv defuses spreadsheet formulas', () => {
		expect(buildCsv(['A'], [['=HYPERLINK("x")'], ['+1'], ['-2'], ['@SUM(A1)'], ['ok']])).toBe('A\r\n"\'=HYPERLINK(""x"")"\r\n\'+1\r\n\'-2\r\n\'@SUM(A1)\r\nok');
	});

	test('slugifyFilename creates safe download names', () => {
		expect(slugifyFilename('My Chart (final) v2', 'chart')).toBe('my-chart-final-v2');
		expect(slugifyFilename('!!!', 'data')).toBe('data');
		expect(slugifyFilename('', 'fallback')).toBe('fallback');
		expect(slugifyFilename('a'.repeat(100), 'x')).toHaveLength(64);
	});

	test('quizQuestion resolves answers against the options and drops unresolved ones', () => {
		expect(quizQuestion({question: 'Q', options: ['London', 'Paris'], answer: 'Paris '})?.answer).toBe(1);
		expect(quizQuestion({question: 'Q', options: ['', 'A', 'B'], answer: 2})).toMatchObject({options: ['A', 'B'], answer: 1});
		expect(quizQuestion({question: 'Q', options: ['A', 'B'], answer: 'C'})).toBeNull();
		expect(quizQuestion({question: 'Q', options: ['A', 'B'], answer: 5})).toBeNull();
		expect(quizQuestion({question: 'Q', options: ['', 'A'], answer: 0})).toBeNull();
	});
});

describe('layoutDiagram', () => {
	test('lays out a DAG from top to bottom and accepts string node shorthand', () => {
		const result = layoutDiagram(['Start', {id: 'mid', title: 'Process'}, {id: 'end', title: 'Done'}], [
			{from: 'Start', to: 'mid', label: 'next'},
			{from: 'mid', to: 'end'},
			{from: 'mid', to: 'missing'},
		]);
		expect(result.nodes.length).toBe(3);
		expect(result.edges.length).toBe(2);
		const byId = new Map(result.nodes.map(n => [n.id, n]));
		expect(byId.get('Start')!.y).toBeLessThan(byId.get('mid')!.y);
		expect(byId.get('mid')!.y).toBeLessThan(byId.get('end')!.y);
	});

	test('terminates cleanly on cycles and keeps disconnected nodes', () => {
		const result = layoutDiagram(
			[
				{id: 'a', title: 'A'},
				{id: 'b', title: 'B'},
				{id: 'c', title: 'Isolated'},
			],
			[
				{from: 'a', to: 'b'},
				{from: 'b', to: 'a'},
			]
		);
		expect(result.nodes.length).toBe(3);
		expect(result.edges.length).toBe(2);
		expect(result.nodes.every(n => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true);
	});
});

describe('new interactive UI components markdown export', () => {
	test('exports Show, Accordion, Callout, Progress, Switch, Segmented, ChoiceCards, Checklist, Quiz, Flashcards, Diagram and Donut/Stacked Chart', () => {
		const source = [
			'<State show={true} hide={false} mode="pro" picks={["a", "b"]} done={["s1"]} doneMap={{s1: false, s2: true}} on={true} />',
			'<Show when={show}><Text>Visible</Text></Show>',
			'<Show when={hide}><Text>Hidden</Text></Show>',
			'<Accordion title="Details"><Text>More info</Text></Accordion>',
			'<Timeline title="How it works"><Step title="Build" description="Compile assets" tone="info" badge="01"><Text>Step body</Text></Step></Timeline>',
			'<Callout variant="tip" title="Note"><Text>Helpful hint</Text></Callout>',
			'<Progress value={3} max={4} label="Completion" />',
			'<Switch bind="on" label="Alerts" />',
			'<Segmented bind="mode" label="Tier" options={[{value: "free", label: "Free"}, {value: "pro", label: "Pro"}]} />',
			'<ChoiceCards bind="picks" label="Topics" multi options={[{value: "a", label: "Alpha"}, {value: "b", label: "Beta"}]} />',
			'<Checklist bind="done" title="Tasks" items={[{id: "s1", label: "First"}, {id: "s2", label: "Second"}]} />',
			'<Checklist bind="doneMap" title="MapTasks" items={[{id: "s1", label: "One"}, {id: "s2", label: "Two"}]} />',
			'<Quiz title="Quick Quiz" questions={[{question: "2+2?", options: ["3", "4"], answer: 1, explanation: "Basic math"}]} />',
			'<Flashcards title="Deck" cards={[{front: "H2O", back: "Water"}]} />',
			'<Diagram title="Flow" nodes={[{id: "a", title: "Input"}, {id: "b", title: "Output"}]} edges={[{from: "a", to: "b", label: "transform"}]} />',
			'<Chart type="donut" title="Share" data={[{label: "A", value: 60}, {label: "B", value: 40}]} />',
			'<Chart type="stacked" title="Stack" data={[{label: "Q1", a: 10, b: 20}]} />',
		].join('\n');

		const md = interactiveUiToMarkdown(source);
		expect(md).toContain('Visible');
		expect(md).not.toContain('Hidden');
		expect(md).toContain('#### Details');
		expect(md).toContain('#### How it works');
		expect(md).toContain('- **Build** `01`');
		expect(md).toContain('Compile assets');
		expect(md).toContain('Step body');
		expect(md).toContain('> **Note**');
		expect(md).toContain('> Helpful hint');
		expect(md).toContain('- **Completion**: 75%');
		expect(md).toContain('- [x] Alerts');
		expect(md).toContain('- **Tier**: Pro');
		expect(md).toContain('- **Topics**: Alpha, Beta');
		expect(md).toContain('- [x] First');
		expect(md).toContain('- [ ] Second');
		expect(md).toContain('- [ ] One');
		expect(md).toContain('- [x] Two');
		expect(md).toContain('1. **2+2?**');
		expect(md).toContain('   - [x] 4');
		expect(md).toContain('- **H2O** — Water');
		expect(md).toContain('- Input -> Output (transform)');
		expect(md).toContain('**Share**');
		expect(md).toContain('**Stack**');
	});
});
