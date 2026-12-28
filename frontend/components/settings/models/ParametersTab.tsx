import {cx} from '../../../lib/utils';
import {View, Text} from 'nsh';
import {each, onKeys} from '../../../lib/vue';
import {HtmlButton} from '../../../ui/html';
import {ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectGroup, ShadSelectItem, ShadInput, ShadButton, ShadSwitch} from '../../../ui';
import {Plus, X} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import ParamCard from './ParamCard';
import {ref, computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

type SliderParam = {key: string; def: number; min: number; max: number; step: number; show: (v: number) => string; labels: string[]};

export default function SettingsModelsParametersTab(
	props: {
		form: Record<string, any>;
		capabilities: string[];
	} & ComponentProps
) {
	const store = useMainStore();
	const newStopSequence = ref('');

	const t = (key: string) => store.getTranslation(`settings.models.editor.${key}`);
	const plain = (v: number) => String(v);
	const fixed = (v: number) => v.toFixed(2);
	const signed = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(2);
	const penalty = {min: -2, max: 2, step: 0.01, show: signed, labels: ['-2', '0', '+2']};

	const topLogprobs: SliderParam = {key: 'top_logprobs', def: 5, min: 0, max: 20, step: 1, show: plain, labels: ['0', '20']};

	const groups = computed<{label: string; params: SliderParam[]}[]>(() => [
		{
			label: 'param_group_core',
			params: [
				{
					key: 'temperature',
					def: 0.7,
					min: 0,
					max: 2,
					step: 0.01,
					show: fixed,
					labels: [`0 — ${t('temperature_label_low')}`, `${t('temperature_label_high')} — 2`],
				},
				{key: 'max_tokens', def: 4096, min: 256, max: 128000, step: 256, show: v => v.toLocaleString(), labels: ['256', '128 000']},
			],
		},
		{
			label: 'param_group_token',
			params: [
				{key: 'top_p', def: 1, min: 0, max: 1, step: 0.01, show: fixed, labels: ['0', '1']},
				{key: 'top_k', def: 40, min: 1, max: 500, step: 1, show: plain, labels: ['1', '500']},
			],
		},
		{
			label: 'param_group_penalties',
			params: [
				{key: 'frequency_penalty', def: 0, ...penalty},
				{key: 'presence_penalty', def: 0, ...penalty},
			],
		},
	]);

	function cardProps(p: SliderParam) {
		const value: number | null = props.form.sampling[p.key];
		return {
			label: t(p.key),
			tooltip: t(`${p.key}_tooltip`),
			enabled: value !== null,
			display: value === null ? undefined : p.show(value),
			min: p.min,
			max: p.max,
			step: p.step,
			labels: p.labels,
		};
	}

	const hasEffortReasoning = computed(() => props.capabilities.some(c => c.startsWith('REASONING_EFFORT_')));
	const hasBudgetReasoning = computed(() => props.capabilities.some(c => c.startsWith('REASONING_BUDGET_TOKENS_')));

	const availableEffortLevels = computed(() =>
		['none', 'minimal', 'low', 'medium', 'high', 'xhigh'].filter(e => props.capabilities.includes(`REASONING_EFFORT_${e.toUpperCase()}`))
	);

	const reasoningBudgetRange = computed(() => {
		for (const cap of props.capabilities) {
			const match = cap.match(/REASONING_BUDGET_TOKENS_(\d+)_(\d+)/);
			if (match) return {min: parseInt(match[1] ?? '0'), max: parseInt(match[2] ?? '0')};
		}
		return {min: 1024, max: 32768};
	});

	function effortLabel(effort: string): string {
		return store.getTranslation(`chat.reasoning_selector.${effort === 'xhigh' ? 'extra_high' : effort}`);
	}

	function toggle(target: Record<string, any>, key: string, defaultValue: any) {
		target[key] = target[key] !== null ? null : defaultValue;
	}

	function addStopSequence() {
		const seq = newStopSequence.value.trim();
		if (!seq) return;
		if (!props.form.sampling.stop) props.form.sampling.stop = [];
		if (!props.form.sampling.stop.includes(seq)) props.form.sampling.stop.push(seq);
		newStopSequence.value = '';
	}

	return (
		<View class='shrink min-w-auto block space-y-6' classList={props.classList}>
			<View class='block'>
				<Text class='text-base font-semibold text-foreground mb-1' role='header' accessibilityLevel={3}>
					{t('parameters')}
				</Text>
				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
					{t('parameters_desc')}
				</Text>
			</View>
			<Each of={each(groups.value)} key={group => group.label}>
				{group => (
					<View class='block space-y-3'>
						<Text class={cx('text-xs font-semibold uppercase tracking-wider text-muted-foreground')} web={{element: 'p'}}>
							{t(group().label)}
						</Text>
						<View class='grid grid-cols-1 sm:grid-cols-2 gap-3'>
							<Each of={each(group().params)} key={p => p.key}>
								{p => (
									<ParamCard
										modelValue={props.form.sampling[p().key]}
										onUpdateModelValue={($value: any) => {
											props.form.sampling[p().key] = $value;
										}}
										{...cardProps(p())}
										onToggle={() => {
											toggle(props.form.sampling, p().key, p().def);
										}}
									/>
								)}
							</Each>
						</View>
					</View>
				)}
			</Each>
			<If when={hasEffortReasoning.value || hasBudgetReasoning.value}>
				<View class='block space-y-3'>
					<Text class={cx('text-xs font-semibold uppercase tracking-wider text-muted-foreground')} web={{element: 'p'}}>
						{t('param_group_reasoning')}
					</Text>
					<View class='grid grid-cols-1 sm:grid-cols-2 gap-3'>
						<If when={hasEffortReasoning.value}>
							<ParamCard
								label={t('reasoning_effort')}
								tooltip={t('reasoning_effort_tooltip')}
								enabled={props.form.reasoning_effort !== null}
								onToggle={() => {
									toggle(props.form, 'reasoning_effort', availableEffortLevels.value[1] ?? availableEffortLevels.value[0] ?? 'medium');
								}}
							>
								<ShadSelect
									modelValue={props.form.reasoning_effort}
									onUpdateModelValue={($value: any) => {
										props.form.reasoning_effort = $value;
									}}
								>
									<ShadSelectTrigger class='h-8 text-xs w-full'>
										<ShadSelectValue placeholder={t('reasoning_effort_placeholder')} />
									</ShadSelectTrigger>
									<ShadSelectContent>
										<ShadSelectGroup>
											<Each of={each(availableEffortLevels.value)} key={effort => effort}>
												{effort => (
													<ShadSelectItem class='text-xs' value={effort()}>
														<Text>{effortLabel(effort())}</Text>
													</ShadSelectItem>
												)}
											</Each>
										</ShadSelectGroup>
									</ShadSelectContent>
								</ShadSelect>
							</ParamCard>
						</If>
						<If when={hasBudgetReasoning.value}>
							<ParamCard
								modelValue={props.form.reasoning_budget_tokens}
								onUpdateModelValue={($value: any) => {
									props.form.reasoning_budget_tokens = $value;
								}}
								label={t('reasoning_budget')}
								tooltip={t('reasoning_budget_tooltip')}
								enabled={props.form.reasoning_budget_tokens !== null}
								display={`${Math.round((props.form.reasoning_budget_tokens ?? 0) / 1024)}K`}
								min={reasoningBudgetRange.value.min}
								max={reasoningBudgetRange.value.max}
								step={1024}
								labels={[`${Math.round(reasoningBudgetRange.value.min / 1024)}K`, `${Math.round(reasoningBudgetRange.value.max / 1024)}K`]}
								onToggle={() => {
									toggle(props.form, 'reasoning_budget_tokens', reasoningBudgetRange.value.min);
								}}
							/>
						</If>
					</View>
				</View>
			</If>
			<View class='block space-y-3'>
				<Text class={cx('text-xs font-semibold uppercase tracking-wider text-muted-foreground')} web={{element: 'p'}}>
					{t('param_group_advanced')}
				</Text>
				<View class='grid grid-cols-1 sm:grid-cols-2 gap-3'>
					<ParamCard
						label={t('seed')}
						tooltip={t('seed_tooltip')}
						enabled={props.form.sampling.seed !== null}
						onToggle={() => {
							toggle(props.form.sampling, 'seed', 42);
						}}
					>
						<ShadInput
							class='h-8 text-xs font-mono'
							modelValue={props.form.sampling.seed}
							onUpdateModelValue={($value: any) => {
								props.form.sampling.seed = $value === '' ? '' : Number($value);
							}}
							type='number'
							min='0'
							step='1'
							placeholder={t('seed_placeholder')}
						/>
					</ParamCard>
					<ParamCard
						label={t('stop_sequences')}
						tooltip={t('stop_sequences_tooltip')}
						enabled={props.form.sampling.stop !== null}
						onToggle={() => {
							toggle(props.form.sampling, 'stop', []);
						}}
					>
						<If when={props.form.sampling.stop?.length > 0}>
							<View class='flex flex-wrap gap-1'>
								<Each of={each(props.form.sampling.stop)} key={(seq, idx) => idx}>
									{(seq, idx) => (
										<View class='shrink min-w-auto flex items-center gap-1 rounded-md bg-muted py-0.5 pl-2 pr-0.5 text-xs font-mono'>
											<Text class='shrink min-w-auto'>{seq()}</Text>
											<HtmlButton
												class='shrink inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors'
												type='button'
												accessibilityLabel={`${store.getTranslation('common.delete')} ${seq()}`}
												onClick={() => {
													props.form.sampling.stop.splice(idx(), 1);
												}}
											>
												<X class='h-3 w-3' accessibilityElementsHidden />
											</HtmlButton>
										</View>
									)}
								</Each>
							</View>
						</If>
						<View class='flex gap-1.5'>
							<ShadInput
								class='h-8 text-xs font-mono flex-1'
								modelValue={newStopSequence.value}
								onUpdateModelValue={($value: any) => {
									newStopSequence.value = $value;
								}}
								accessibilityLabel={t('stop_sequences')}
								placeholder={t('stop_sequences_placeholder')}
								onKeydown={onKeys('enter.prevent', addStopSequence)}
							/>
							<ShadButton
								class={cx('h-8 w-8 flex-shrink-0')}
								variant='outline'
								size='icon'
								accessibilityLabel={store.getTranslation('common.add')}
								disabled={!newStopSequence.value.trim()}
								onClick={addStopSequence}
							>
								<Plus class='h-3.5 w-3.5' accessibilityElementsHidden />
							</ShadButton>
						</View>
					</ParamCard>
					<Each of={each(['parallel_tool_calls', 'logprobs'])} key={key => key}>
						{key => (
							<ParamCard
								label={t(key())}
								tooltip={t(`${key()}_tooltip`)}
								enabled={props.form.sampling[key()] !== null}
								onToggle={() => {
									toggle(props.form.sampling, key(), key() === 'parallel_tool_calls');
								}}
								extraSlot={() => (
									<If when={props.form.sampling[key()] !== null}>
										<ShadSwitch
											modelValue={props.form.sampling[key()]}
											onUpdateModelValue={($value: any) => {
												props.form.sampling[key()] = $value;
											}}
										/>
									</If>
								)}
							/>
						)}
					</Each>
					<If when={props.form.sampling.logprobs}>
						<ParamCard
							modelValue={props.form.sampling.top_logprobs}
							onUpdateModelValue={($value: any) => {
								props.form.sampling.top_logprobs = $value;
							}}
							{...cardProps(topLogprobs)}
							onToggle={() => {
								toggle(props.form.sampling, 'top_logprobs', topLogprobs.def);
							}}
						/>
					</If>
				</View>
			</View>
		</View>
	);
}
