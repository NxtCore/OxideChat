import {describe, expect, test} from 'bun:test';
import {readdirSync, readFileSync} from 'node:fs';
import {
	collectInitialState,
	evaluateExpression,
	evaluateStateUpdates,
	hasInteractiveUi,
	interactiveUiToMarkdown,
	parseInteractiveUi,
	splitInteractiveSegments,
	buildUiPrompt,
	UI_COMPONENTS,
	uiPacks,
} from './index';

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
		const views = new Set(readdirSync(new URL('../../components/chat/interactive/ui/', import.meta.url)).map(file => file.replace(/\.vue$/, '')));
		const drawnByParent = new Set(['State', 'Tab']);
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
