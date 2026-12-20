<template>
	<div v-if="node.kind === 'text' && textHtml" class="prose prose-sm dark:prose-invert max-w-none" v-html="textHtml" />
	<template v-else-if="node.kind === 'text'">{{ node.text }}</template>
	<template v-else-if="node.kind === 'expr'">{{ exprDisplay }}</template>
	<template v-else-if="node.tag === 'State'" />
	<template v-else-if="node.tag === 'UI'">
		<InteractiveUiNode
			v-for="(child, idx) in node.children"
			:key="`${path}-${idx}`"
			:node="child"
			:path="`${path}-${idx}`"
			:state="state"
			:initial-state="initialState"
			:disabled="disabled"
			@update-state="(patch, immediate) => emit('update-state', patch, immediate)"
			@action="payload => emit('action', payload)"
		/>
	</template>

	<div v-else-if="node.tag === 'Box'" :class="boxClasses">
		<InteractiveUiNode
			v-for="(child, idx) in node.children"
			:key="`${path}-${idx}`"
			:node="child"
			:path="`${path}-${idx}`"
			:state="state"
			:initial-state="initialState"
			:disabled="disabled"
			@update-state="(patch, immediate) => emit('update-state', patch, immediate)"
			@action="payload => emit('action', payload)"
		/>
	</div>

	<ShadCard v-else-if="node.tag === 'Card'" class="gap-3 py-4" data-testid="interactive-card">
		<ShadCardHeader v-if="strProp('title') || strProp('description')" class="px-4 py-0">
			<ShadCardTitle v-if="strProp('title')" class="text-base">{{ strProp('title') }}</ShadCardTitle>
			<ShadCardDescription v-if="strProp('description')">{{ strProp('description') }}</ShadCardDescription>
		</ShadCardHeader>
		<ShadCardContent class="space-y-3 px-4 py-0">
			<InteractiveUiNode
				v-for="(child, idx) in node.children"
				:key="`${path}-${idx}`"
				:node="child"
				:path="`${path}-${idx}`"
				:state="state"
				:initial-state="initialState"
				:disabled="disabled"
				@update-state="(patch, immediate) => emit('update-state', patch, immediate)"
				@action="payload => emit('action', payload)"
			/>
		</ShadCardContent>
	</ShadCard>

	<component :is="headingTag" v-else-if="node.tag === 'Heading'" :class="headingClass">
		<InteractiveUiNode
			v-for="(child, idx) in node.children"
			:key="`${path}-${idx}`"
			:node="child"
			:path="`${path}-${idx}`"
			:state="state"
			:initial-state="initialState"
			:disabled="disabled"
			@update-state="(patch, immediate) => emit('update-state', patch, immediate)"
			@action="payload => emit('action', payload)"
		/>
	</component>

	<p v-else-if="node.tag === 'Text'" :class="textClass">
		<InteractiveUiNode
			v-for="(child, idx) in node.children"
			:key="`${path}-${idx}`"
			:node="child"
			:path="`${path}-${idx}`"
			:state="state"
			:initial-state="initialState"
			:disabled="disabled"
			@update-state="(patch, immediate) => emit('update-state', patch, immediate)"
			@action="payload => emit('action', payload)"
		/>
	</p>

	<ShadBadge v-else-if="node.tag === 'Badge'" :variant="badgeVariant">
		<InteractiveUiNode
			v-for="(child, idx) in node.children"
			:key="`${path}-${idx}`"
			:node="child"
			:path="`${path}-${idx}`"
			:state="state"
			:initial-state="initialState"
			:disabled="disabled"
			@update-state="(patch, immediate) => emit('update-state', patch, immediate)"
			@action="payload => emit('action', payload)"
		/>
	</ShadBadge>

	<ShadSeparator v-else-if="node.tag === 'Divider'" />

	<div v-else-if="node.tag === 'Metric'" class="rounded-lg border border-border bg-muted/30 px-3.5 py-2.5" data-testid="interactive-metric">
		<p v-if="strProp('label')" class="text-xs font-medium text-muted-foreground">{{ strProp('label') }}</p>
		<p class="mt-0.5 text-xl font-semibold tracking-tight tabular-nums text-foreground" data-testid="interactive-metric-value">
			{{ formattedMetricValue }}
		</p>
		<p v-if="strProp('detail')" class="mt-0.5 text-xs text-muted-foreground">{{ strProp('detail') }}</p>
	</div>

	<ShadTabs
		v-else-if="node.tag === 'Tabs'"
		:model-value="activeTabValue"
		class="w-full"
		@update:model-value="onTabChange"
	>
		<ShadTabsList>
			<ShadTabsTrigger v-for="tab in tabChildren" :key="tab.value" :value="tab.value">
				{{ tab.label }}
			</ShadTabsTrigger>
		</ShadTabsList>
		<ShadTabsContent v-for="(tab, tIdx) in tabChildren" :key="tab.value" :value="tab.value" class="mt-3 space-y-3">
			<InteractiveUiNode
				v-for="(child, idx) in tab.node.children"
				:key="`${path}-tab-${tIdx}-${idx}`"
				:node="child"
				:path="`${path}-tab-${tIdx}-${idx}`"
				:state="state"
				:initial-state="initialState"
				:disabled="disabled"
				@update-state="(patch, immediate) => emit('update-state', patch, immediate)"
				@action="payload => emit('action', payload)"
			/>
		</ShadTabsContent>
	</ShadTabs>

	<InteractiveTable
		v-else-if="node.tag === 'Table'"
		:columns="arrayProp('columns')"
		:rows="arrayProp('rows')"
		:sortable="boolProp('sortable')"
		:caption="strProp('caption') || undefined"
	/>

	<InteractiveChart
		v-else-if="node.tag === 'Chart'"
		:type="strProp('type') || 'bar'"
		:data="arrayProp('data')"
		:x-key="strProp('xKey') || undefined"
		:y-keys="stringArrayProp('yKeys')"
		:title="strProp('title') || undefined"
		:unit="strProp('unit') || undefined"
	/>

	<div v-else-if="node.tag === 'Slider'" class="space-y-2" :data-testid="bindKey ? `interactive-slider-${bindKey}` : 'interactive-slider'">
		<div class="flex items-center justify-between gap-2 text-sm">
			<ShadLabel v-if="strProp('label')" class="text-xs font-medium text-foreground">{{ strProp('label') }}</ShadLabel>
			<span class="text-xs font-semibold tabular-nums text-primary" :data-testid="bindKey ? `interactive-slider-value-${bindKey}` : undefined">
				{{ strProp('prefix') }}{{ sliderNumber }}{{ strProp('suffix') }}
			</span>
		</div>
		<ShadSlider
			:model-value="[sliderNumber]"
			:min="sliderMin"
			:max="sliderMax"
			:step="sliderStep"
			@update:model-value="onSliderUpdate"
			@value-commit="onSliderCommit"
		/>
	</div>

	<label
		v-else-if="node.tag === 'Checkbox'"
		class="flex cursor-pointer items-start gap-2.5 rounded-md py-1"
		:data-testid="bindKey ? `interactive-checkbox-${bindKey}` : 'interactive-checkbox'"
	>
		<ShadCheckbox
			class="mt-0.5"
			:model-value="checkboxValue"
			@update:model-value="onCheckboxChange"
		/>
		<span class="space-y-0.5 leading-tight">
			<span v-if="strProp('label')" class="block text-sm font-medium text-foreground">{{ strProp('label') }}</span>
			<span v-if="strProp('description')" class="block text-xs text-muted-foreground">{{ strProp('description') }}</span>
		</span>
	</label>

	<div v-else-if="node.tag === 'Select'" class="space-y-1.5" :data-testid="bindKey ? `interactive-select-${bindKey}` : 'interactive-select'">
		<ShadLabel v-if="strProp('label')" class="text-xs font-medium text-foreground">{{ strProp('label') }}</ShadLabel>
		<ShadSelect :model-value="selectValue" @update:model-value="onSelectChange">
			<ShadSelectTrigger class="w-full">
				<ShadSelectValue :placeholder="strProp('placeholder') || store.getTranslation('chat.interactive_ui.select_placeholder')" />
			</ShadSelectTrigger>
			<ShadSelectContent>
				<ShadSelectItem v-for="opt in selectOptions" :key="opt.value" :value="opt.value">
					{{ opt.label }}
				</ShadSelectItem>
			</ShadSelectContent>
		</ShadSelect>
	</div>

	<div v-else-if="node.tag === 'Input'" class="space-y-1.5" :data-testid="bindKey ? `interactive-input-${bindKey}` : 'interactive-input'">
		<ShadLabel v-if="strProp('label')" class="text-xs font-medium text-foreground">{{ strProp('label') }}</ShadLabel>
		<ShadTextarea
			v-if="boolProp('multiline')"
			:model-value="inputValue"
			:placeholder="strProp('placeholder') || undefined"
			rows="3"
			@update:model-value="onInputChange"
			@blur="onInputBlur"
		/>
		<ShadInput
			v-else
			:type="inputType"
			:model-value="inputValue"
			:placeholder="strProp('placeholder') || undefined"
			@update:model-value="onInputChange"
			@blur="onInputBlur"
		/>
	</div>

	<ShadButton
		v-else-if="node.tag === 'Button'"
		type="button"
		:variant="buttonVariant"
		size="sm"
		:disabled="isButtonDisabled"
		:data-testid="buttonTestId"
		@click="onButtonClick"
	>
		<template v-if="strProp('label')">{{ strProp('label') }}</template>
		<template v-else>
			<InteractiveUiNode
				v-for="(child, idx) in node.children"
				:key="`${path}-${idx}`"
				:node="child"
				:path="`${path}-${idx}`"
				:state="state"
				:initial-state="initialState"
				:disabled="disabled"
				@update-state="(patch, immediate) => emit('update-state', patch, immediate)"
				@action="payload => emit('action', payload)"
			/>
		</template>
	</ShadButton>

	<form v-else-if="node.tag === 'Form'" class="space-y-3" data-testid="interactive-form" @submit.prevent="onFormSubmit">
		<InteractiveUiNode
			v-for="(child, idx) in node.children"
			:key="`${path}-${idx}`"
			:node="child"
			:path="`${path}-${idx}`"
			:state="state"
			:initial-state="initialState"
			:disabled="disabled"
			@update-state="(patch, immediate) => emit('update-state', patch, immediate)"
			@action="payload => emit('action', payload)"
		/>
		<div class="flex flex-wrap items-center gap-2 pt-1">
			<ShadButton type="submit" size="sm" :disabled="disabled" data-testid="interactive-form-submit">
				{{ strProp('submitLabel') || store.getTranslation('chat.interactive_ui.submit') }}
			</ShadButton>
			<ShadButton
				v-if="strProp('resetLabel')"
				type="button"
				variant="outline"
				size="sm"
				data-testid="interactive-form-reset"
				@click="onFormReset"
			>
				{{ strProp('resetLabel') }}
			</ShadButton>
		</div>
	</form>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import {
	asBoolean,
	asEnum,
	asNumber,
	asString,
	evaluateExpression,
	evaluateStateUpdates,
	isSafeStateKey,
	resolveProps,
	type UiElementNode,
	type UiNode,
} from '~/utils/interactiveUi';
import InteractiveChart from './InteractiveChart.vue';
import InteractiveTable from './InteractiveTable.vue';

export interface InteractiveActionEvent {
	action: string;
	label: string;
	prompt?: string;
	payload?: Record<string, unknown>;
}

const store = useMainStore();
const {renderComplete} = useMarkdown();

const props = defineProps<{
	node: UiNode;
	path: string;
	state: Record<string, unknown>;
	initialState: Record<string, unknown>;
	disabled?: boolean;
}>();

const emit = defineEmits<{
	'update-state': [patch: Record<string, unknown>, immediate: boolean];
	action: [event: InteractiveActionEvent];
}>();

const textHtml = computed(() => {
	if (props.node.kind !== 'text') return '';
	const text = props.node.text.trim();
	return text.includes('\n') ? renderComplete(text) : '';
});

const resolved = computed<Record<string, unknown>>(() => {
	if (props.node.kind !== 'element') return {};
	return resolveProps(props.node.props, props.state);
});

const exprDisplay = computed(() => {
	if (props.node.kind !== 'expr') return '';
	const res = evaluateExpression(props.node.source, props.state);
	if (!res.ok || res.value === null || res.value === undefined) return '';
	return String(res.value);
});

function strProp(name: string, fallback = ''): string {
	return asString(resolved.value[name], fallback);
}

function numProp(name: string, fallback: number): number {
	return asNumber(resolved.value[name], fallback);
}

function boolProp(name: string, fallback = false): boolean {
	return asBoolean(resolved.value[name], fallback);
}

function arrayProp(name: string): unknown[] {
	const v = resolved.value[name];
	return Array.isArray(v) ? v : [];
}

function stringArrayProp(name: string): string[] | undefined {
	const v = resolved.value[name];
	if (!Array.isArray(v)) return undefined;
	return v.map(item => asString(item)).filter(Boolean);
}

const bindKey = computed(() => {
	const key = strProp('bind');
	return isSafeStateKey(key) ? key : '';
});

const boxClasses = computed(() => {
	const cols = Math.trunc(numProp('columns', 0));
	const gap = asEnum(resolved.value.gap, ['sm', 'md', 'lg'] as const, 'md');
	const gapClass = gap === 'sm' ? 'gap-2' : gap === 'lg' ? 'gap-5' : 'gap-3';
	const padded = boolProp('padded') ? 'p-3.5' : '';
	const bordered = boolProp('bordered') ? 'rounded-lg border border-border bg-card' : '';

	if (cols >= 1 && cols <= 4) {
		const gridCols = cols === 1 ? 'grid-cols-1' : cols === 2 ? 'grid-cols-1 sm:grid-cols-2' : cols === 3 ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2 md:grid-cols-4';
		return ['grid', gridCols, gapClass, padded, bordered];
	}

	const dir = asEnum(resolved.value.direction, ['column', 'row'] as const, 'column');
	const wrap = boolProp('wrap') ? 'flex-wrap' : '';
	const align = asEnum(resolved.value.align, ['start', 'center', 'end', 'stretch'] as const, 'stretch');
	const justify = asEnum(resolved.value.justify, ['start', 'between', 'center', 'end'] as const, 'start');
	const alignClass = align === 'start' ? 'items-start' : align === 'center' ? 'items-center' : align === 'end' ? 'items-end' : 'items-stretch';
	const justifyClass = justify === 'between' ? 'justify-between' : justify === 'center' ? 'justify-center' : justify === 'end' ? 'justify-end' : 'justify-start';
	return ['flex', dir === 'row' ? 'flex-row' : 'flex-col', wrap, gapClass, alignClass, justifyClass, padded, bordered];
});

const headingLevel = computed(() => Math.max(1, Math.min(4, Math.trunc(numProp('level', 3)))));
const headingTag = computed(() => `h${headingLevel.value}`);
const headingClass = computed(() => {
	switch (headingLevel.value) {
		case 1:
			return 'text-xl font-bold tracking-tight text-foreground';
		case 2:
			return 'text-lg font-semibold tracking-tight text-foreground';
		case 4:
			return 'text-sm font-semibold text-foreground';
		default:
			return 'text-base font-semibold text-foreground';
	}
});

const textClass = computed(() => {
	const variant = asEnum(resolved.value.variant, ['default', 'muted', 'lead', 'mono', 'success', 'warning', 'destructive'] as const, 'default');
	const size = asEnum(resolved.value.size, ['xs', 'sm', 'md', 'lg'] as const, 'sm');
	const variantClass =
		variant === 'muted'
			? 'text-muted-foreground'
			: variant === 'lead'
				? 'text-foreground/90 leading-relaxed'
				: variant === 'mono'
					? 'font-mono text-foreground'
					: variant === 'success'
						? 'text-primary'
						: variant === 'warning'
							? 'text-warning'
							: variant === 'destructive'
								? 'text-destructive'
								: 'text-foreground';
	const sizeClass = size === 'xs' ? 'text-xs' : size === 'lg' ? 'text-base' : size === 'md' ? 'text-sm' : 'text-sm';
	return [variantClass, sizeClass, boolProp('bold') ? 'font-semibold' : ''];
});

const badgeVariant = computed(() => asEnum(resolved.value.variant, ['default', 'secondary', 'outline', 'destructive'] as const, 'secondary'));

const formattedMetricValue = computed(() => {
	const v = resolved.value.value;
	if (v === null || v === undefined) return '—';
	if (typeof v === 'number') return Number.isFinite(v) ? v.toLocaleString() : '—';
	return String(v);
});

const tabChildren = computed(() => {
	if (props.node.kind !== 'element' || props.node.tag !== 'Tabs') return [];
	return props.node.children
		.filter((c): c is UiElementNode => c.kind === 'element' && c.tag === 'Tab')
		.map((tab, idx) => {
			const tp = resolveProps(tab.props, props.state);
			const value = asString(tp.value, `tab-${idx}`);
			const label = asString(tp.label, value);
			return {value, label, node: tab};
		});
});

const localTab = ref('');
const activeTabValue = computed(() => {
	if (bindKey.value && typeof props.state[bindKey.value] === 'string' && props.state[bindKey.value]) {
		return props.state[bindKey.value] as string;
	}
	if (localTab.value) return localTab.value;
	const def = strProp('defaultValue');
	if (def) return def;
	return tabChildren.value[0]?.value ?? '';
});

function onTabChange(val: string | number) {
	const str = String(val);
	localTab.value = str;
	if (bindKey.value) {
		emit('update-state', {[bindKey.value]: str}, true);
	}
}

const sliderMin = computed(() => numProp('min', 0));
const sliderMax = computed(() => Math.max(sliderMin.value, numProp('max', 100)));
const sliderStep = computed(() => {
	const s = numProp('step', 1);
	return s > 0 ? s : 1;
});
const sliderNumber = computed(() => {
	const raw = bindKey.value && Object.hasOwn(props.state, bindKey.value) ? props.state[bindKey.value] : sliderMin.value;
	const n = asNumber(raw, sliderMin.value);
	return Math.min(sliderMax.value, Math.max(sliderMin.value, n));
});

function onSliderUpdate(vals: number[] | undefined) {
	const next = vals?.[0];
	if (bindKey.value && typeof next === 'number' && Number.isFinite(next)) {
		emit('update-state', {[bindKey.value]: next}, false);
	}
}

function onSliderCommit(vals: number[]) {
	const next = vals?.[0];
	if (bindKey.value && typeof next === 'number' && Number.isFinite(next)) {
		emit('update-state', {[bindKey.value]: next}, true);
	}
}

const checkboxValue = computed(() => Boolean(bindKey.value && Object.hasOwn(props.state, bindKey.value) ? props.state[bindKey.value] : false));

function onCheckboxChange(val: boolean | 'indeterminate') {
	if (bindKey.value) {
		emit('update-state', {[bindKey.value]: val === true}, true);
	}
}

const selectOptions = computed(() => {
	const raw = arrayProp('options');
	return raw
		.map(item => {
			if (typeof item === 'string' || typeof item === 'number') {
				const s = String(item);
				return {value: s, label: s};
			}
			if (item && typeof item === 'object') {
				const rec = item as Record<string, unknown>;
				const value = asString(rec.value);
				const label = asString(rec.label, value);
				return value ? {value, label} : null;
			}
			return null;
		})
		.filter((item): item is {value: string; label: string} => item !== null && item.value.length > 0);
});

const selectValue = computed(() => {
	const raw = bindKey.value && Object.hasOwn(props.state, bindKey.value) ? props.state[bindKey.value] : '';
	return asString(raw);
});

function onSelectChange(val: unknown) {
	if (bindKey.value && val != null) {
		emit('update-state', {[bindKey.value]: String(val)}, true);
	}
}

const inputType = computed(() => asEnum(resolved.value.type, ['text', 'number', 'email', 'date'] as const, 'text'));

const inputValue = computed(() => {
	const raw = bindKey.value && Object.hasOwn(props.state, bindKey.value) ? props.state[bindKey.value] : '';
	return raw == null ? '' : String(raw);
});

function onInputChange(val: string | number) {
	if (!bindKey.value) return;
	if (inputType.value === 'number') {
		const n = Number(val);
		emit('update-state', {[bindKey.value]: Number.isFinite(n) && String(val).trim() !== '' ? n : 0}, false);
	} else {
		emit('update-state', {[bindKey.value]: String(val)}, false);
	}
}

function onInputBlur() {
	if (!bindKey.value) return;
	if (Object.hasOwn(props.state, bindKey.value)) {
		emit('update-state', {[bindKey.value]: props.state[bindKey.value]}, true);
	}
}

const buttonVariant = computed(() => asEnum(resolved.value.variant, ['default', 'secondary', 'outline', 'ghost', 'destructive'] as const, 'default'));
const hasModelAction = computed(() => Boolean(strProp('action') || strProp('prompt')));
const isButtonDisabled = computed(() => boolProp('disabled') || (hasModelAction.value && Boolean(props.disabled)));
const buttonTestId = computed(() => {
	const action = strProp('action');
	return action ? `interactive-button-${action}` : 'interactive-button';
});

function onButtonClick() {
	const setStmt = strProp('set');
	let nextState = props.state;
	if (setStmt) {
		const patch = evaluateStateUpdates(setStmt, props.state);
		if (Object.keys(patch).length > 0) {
			nextState = {...props.state, ...patch};
			emit('update-state', patch, true);
		}
	}

	const action = strProp('action');
	const prompt = strProp('prompt');
	if (!action && !prompt) return;
	if (props.disabled) return;

	const rawPayload = props.node.kind === 'element' ? resolveProps({payload: props.node.props.payload!}, nextState).payload : undefined;
	const payload = rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload) ? (rawPayload as Record<string, unknown>) : undefined;
	emit('action', {
		action,
		label: strProp('label') || action,
		prompt: prompt || undefined,
		payload,
	});
}

function collectBoundKeys(nodes: UiNode[], keys: Set<string>) {
	for (const child of nodes) {
		if (child.kind !== 'element') continue;
		const bind = child.props.bind;
		if (bind?.kind === 'literal' && typeof bind.value === 'string' && isSafeStateKey(bind.value)) {
			keys.add(bind.value);
		}
		if (child.children.length > 0) collectBoundKeys(child.children, keys);
	}
}

function onFormSubmit() {
	if (props.disabled || props.node.kind !== 'element') return;
	const keys = new Set<string>();
	collectBoundKeys(props.node.children, keys);
	const payload: Record<string, unknown> = {};
	for (const key of keys) {
		if (Object.hasOwn(props.state, key)) {
			payload[key] = props.state[key];
		}
	}
	const action = strProp('action', 'submit');
	const label = strProp('submitLabel') || action;
	emit('action', {action, label, payload});
}

function onFormReset() {
	if (props.node.kind !== 'element') return;
	const keys = new Set<string>();
	collectBoundKeys(props.node.children, keys);
	const patch: Record<string, unknown> = {};
	for (const key of keys) {
		if (Object.hasOwn(props.initialState, key)) {
			patch[key] = props.initialState[key];
		}
	}
	if (Object.keys(patch).length > 0) {
		emit('update-state', patch, true);
	}
}
</script>
