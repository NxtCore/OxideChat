import {UI_COMPONENTS} from './components';
import type {UiGroup} from './define';

const GROUP_LABELS: Record<UiGroup, string> = {
	layout: 'Layout and text',
	data: 'Data',
	inputs: 'Inputs',
	actions: 'Actions',
	study: 'Study',
};

const CORE_INTRO = `You can add native interactive UI components to a Markdown answer when a calculator, chart, table, form or other widget genuinely helps. Otherwise answer in plain Markdown.

Rules:
- The components are not React, JSX or HTML: no import, function, useState, <script> or <div> in them. Write them as tags directly in the answer, never in a code fence, and use only those listed below.
- HTML and SVG still work next to them. When the user wants a web page, HTML or SVG, write all of it in one \`\`\`html or \`\`\`svg code block. The chat adds a play button to that block which opens a live preview: inline CSS and scripts run, external files and network requests do not. Never say that HTML cannot be previewed.
- Declare state once with <State key={value} />. Inputs change it with bind="key", and {expressions} read it.
- Close every tag (<Card>...</Card>) or self-close it (<Divider />). Text values go in quotes, numbers, arrays and objects in {...}.
- Inside components write text with <Text> and <Heading>, not Markdown. Keep long explanations outside components.`;

const CORE_OUTRO = `Expressions use state keys and round, min, max, pow, sqrt, clamp, fixed, currency, percent, sum, avg, len, join, upper, lower, and a ? b : c.

Example:
<State bill={60} tip={15} />
<Card title="Tip calculator">
  <Slider bind="bill" label="Bill" min={0} max={300} prefix="$" />
  <Slider bind="tip" label="Tip" min={0} max={30} suffix="%" />
  <Metric label="Total" value={currency(bill * (1 + tip / 100))} />
</Card>`;

/** The packs components belong to, `core` first. */
export function uiPacks(): string[] {
	return [...new Set(['core', ...UI_COMPONENTS.map(def => def.pack)])];
}

function componentLines(pack: string): string {
	const lines: string[] = [];
	for (const [group, label] of Object.entries(GROUP_LABELS)) {
		const snippets = UI_COMPONENTS.filter(def => def.pack === pack && def.group === group && def.prompt).map(def => def.prompt);
		if (snippets.length > 0) lines.push(`- ${label}: ${snippets.join(', ')}`);
	}
	return lines.join('\n');
}

/** System prompt text for one pack: `core` is the whole prompt, other packs only add their component lines. */
export function buildUiPrompt(pack: string): string {
	const lines = componentLines(pack);
	if (pack !== 'core') return `More components:\n${lines}`;
	return `${CORE_INTRO}\n\nComponents:\n${lines}\n\n${CORE_OUTRO}`;
}
