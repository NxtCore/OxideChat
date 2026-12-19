import {isSafeStateKey} from './sandbox';

export const INTERACTIVE_COMPONENT_NAMES = new Set([
	'UI',
	'State',
	'Box',
	'Text',
	'Heading',
	'Card',
	'Divider',
	'Badge',
	'Metric',
	'Tabs',
	'Tab',
	'Table',
	'Chart',
	'Slider',
	'Checkbox',
	'Select',
	'Input',
	'Button',
	'Form',
]);

export type InteractiveComponentName =
	| 'UI'
	| 'State'
	| 'Box'
	| 'Text'
	| 'Heading'
	| 'Card'
	| 'Divider'
	| 'Badge'
	| 'Metric'
	| 'Tabs'
	| 'Tab'
	| 'Table'
	| 'Chart'
	| 'Slider'
	| 'Checkbox'
	| 'Select'
	| 'Input'
	| 'Button'
	| 'Form';

export const VOID_COMPONENTS = new Set<InteractiveComponentName>(['State', 'Divider', 'Metric', 'Table', 'Chart', 'Slider', 'Checkbox', 'Select', 'Input']);

const ALLOWED_PROPS: Record<InteractiveComponentName, ReadonlySet<string>> = {
	UI: new Set([]),
	State: new Set([]),
	Box: new Set(['direction', 'gap', 'columns', 'wrap', 'align', 'justify', 'padded', 'bordered']),
	Text: new Set(['variant', 'size', 'bold']),
	Heading: new Set(['level']),
	Card: new Set(['title', 'description']),
	Divider: new Set([]),
	Badge: new Set(['variant']),
	Metric: new Set(['label', 'value', 'detail']),
	Tabs: new Set(['defaultValue', 'bind']),
	Tab: new Set(['value', 'label']),
	Table: new Set(['columns', 'rows', 'sortable', 'caption']),
	Chart: new Set(['type', 'data', 'xKey', 'yKeys', 'title', 'unit']),
	Slider: new Set(['bind', 'label', 'min', 'max', 'step', 'prefix', 'suffix']),
	Checkbox: new Set(['bind', 'label', 'description']),
	Select: new Set(['bind', 'label', 'options', 'placeholder']),
	Input: new Set(['bind', 'label', 'type', 'placeholder', 'multiline']),
	Button: new Set(['label', 'variant', 'set', 'action', 'prompt', 'payload', 'disabled']),
	Form: new Set(['action', 'submitLabel', 'resetLabel']),
};

export function isKnownComponent(name: string): name is InteractiveComponentName {
	return INTERACTIVE_COMPONENT_NAMES.has(name);
}

export function isAllowedProp(component: InteractiveComponentName, propName: string): boolean {
	if (component === 'State') {
		return isSafeStateKey(propName);
	}
	return ALLOWED_PROPS[component].has(propName);
}

export function asEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
	return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function asNumber(value: unknown, fallback: number): number {
	if (typeof value === 'number' && Number.isFinite(value)) return value;
	if (typeof value === 'string' && value.trim() !== '') {
		const n = Number(value);
		if (Number.isFinite(n)) return n;
	}
	return fallback;
}

export function asBoolean(value: unknown, fallback = false): boolean {
	if (typeof value === 'boolean') return value;
	if (value === 'true') return true;
	if (value === 'false') return false;
	return fallback;
}

export function asString(value: unknown, fallback = ''): string {
	if (typeof value === 'string') return value;
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	return fallback;
}
