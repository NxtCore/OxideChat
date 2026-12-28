import {View, Text} from 'nsh';
import {ShadPopover, ShadPopoverTrigger, ShadButton, ShadPopoverContent, ShadSlider, ShadLabel, ShadInput} from '../../ui';
import {Brain, ChevronDown} from '../../lib/icons';
import {useModelStore} from '../../stores/modelStore';
import {useMainStore} from '../../stores';
import {cn} from '../../lib/utils';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatReasoningSelector(props: ComponentProps) {
	const store = useMainStore();
	const modelStore = useModelStore();
	const t = (key: string) => store.getTranslation(`chat.reasoning_selector.${key}`);
	const title = computed(() => store.getTranslation('chat.composer.reasoning'));
	const tokenLabel = computed(() => t('token_limit'));
	const disabledLabel = computed(() => t('disabled'));

	const efforts = computed(() =>
		['none', 'minimal', 'low', 'medium', 'high', 'xhigh']
			.filter(value => modelStore.availableReasoningEfforts.includes(value.toUpperCase()))
			.map(value => ({value, label: t(value === 'xhigh' ? 'extra_high' : value)}))
	);
	const effortIndex = computed(() =>
		Math.max(
			0,
			efforts.value.findIndex(option => option.value === (modelStore.reasoningEffort ?? 'none'))
		)
	);
	const effortLabel = computed(() => efforts.value[effortIndex.value]?.label);
	const budget = computed(() => {
		for (const capability of modelStore.selectedModel?.capabilities ?? []) {
			const match = capability.match(/^REASONING_BUDGET_TOKENS_(\d+)_(\d+)$/);
			if (match) return {min: Number(match[1]), max: Number(match[2])};
		}
		return null;
	});

	const displayLabel = computed(() => {
		const tokens = budget.value && modelStore.reasoningBudget;
		const label = tokens && tokens % 1024 === 0 ? `${tokens / 1024}K` : tokens?.toLocaleString();
		return [modelStore.reasoningEffort === 'none' || !modelStore.reasoningEffort ? '' : effortLabel.value, label].filter(Boolean).join(' / ') || disabledLabel.value;
	});

	function setEffort(values?: number[]) {
		const option = efforts.value[values?.[0] ?? -1];
		if (option) modelStore.setReasoningEffort(option.value);
	}

	function setBudget(value?: number) {
		if (!budget.value || value === undefined || !Number.isFinite(value)) return;
		const tokens = Math.min(budget.value.max, Math.max(budget.value.min, Math.round(value)));
		modelStore.setReasoningEffort(String(tokens), true);
	}

	function changeBudget(event: Event) {
		const input = event.target as HTMLInputElement;
		if (!input.value) modelStore.setReasoningEffort(null, true);
		else setBudget(input.valueAsNumber);
		input.value = String(modelStore.reasoningBudget ?? '');
	}

	return (
		<ShadPopover>
			<ShadPopoverTrigger asChild>
				<ShadButton
					class='min-w-0 shrink gap-1.5 rounded-full bg-muted/60 text-xs hover:bg-muted'
					variant='ghost'
					size='sm'
					testID='reasoning-selector'
					accessibilityLabel={`${title.value}: ${displayLabel.value}`}
				>
					<Brain accessibilityElementsHidden />
					<Text class='shrink truncate'>{displayLabel.value}</Text>
					<ChevronDown class='size-3 text-muted-foreground' accessibilityElementsHidden />
				</ShadButton>
			</ShadPopoverTrigger>
			<ShadPopoverContent
				class='max-h-[var(--reka-popover-content-available-height)] w-72 max-w-[calc(100vw-1rem)] space-y-4 overflow-y-auto rounded-2xl p-4'
				align='end'
				collisionPadding={8}
				testID='reasoning-panel'
			>
				<If when={efforts.value.length}>
					<View class='block space-y-3'>
						<View class='flex items-center justify-between gap-2 text-sm font-medium'>
							<Text class='shrink min-w-auto'>{title.value}</Text>
							<Text class='shrink min-w-auto text-primary'>{effortLabel.value}</Text>
						</View>
						<If when={efforts.value.length > 1}>
							<ShadSlider
								accessibilityLabel={`${title.value}: ${effortLabel.value}`}
								modelValue={[effortIndex.value]}
								max={efforts.value.length - 1}
								step={1}
								onUpdateModelValue={setEffort}
							/>
							<View class='flex justify-between text-xs text-muted-foreground'>
								<Text class='shrink min-w-auto'>{efforts.value[0]?.label}</Text>
								<Text class='shrink min-w-auto'>{efforts.value.at(-1)?.label}</Text>
							</View>
						</If>
					</View>
				</If>
				<If when={budget.value}>
					<View class='block space-y-3'>
						<View class='flex items-center justify-between gap-2'>
							<ShadLabel for='reasoning-budget'>
								<Text class='shrink min-w-auto'>{tokenLabel.value}</Text>
							</ShadLabel>
							<ShadButton
								class='text-xs text-muted-foreground'
								variant='ghost'
								size='sm'
								disabled={modelStore.reasoningBudget === null}
								onClick={() => {
									modelStore.setReasoningEffort(null, true);
								}}
							>
								<Text class='shrink min-w-auto'>{store.getTranslation('chat.sampling.reset')}</Text>
							</ShadButton>
						</View>
						<If when={budget.value.max > budget.value.min}>
							<ShadSlider
								accessibilityLabel={tokenLabel.value}
								modelValue={[modelStore.reasoningBudget ?? budget.value.min]}
								min={budget.value.min}
								max={budget.value.max}
								step={Math.min(1024, budget.value.max - budget.value.min)}
								onUpdateModelValue={values => setBudget(values?.[0])}
							/>
						</If>
						<ShadInput
							class='h-8'
							id='reasoning-budget'
							type='number'
							min={budget.value.min}
							max={budget.value.max}
							modelValue={modelStore.reasoningBudget ?? ''}
							placeholder={disabledLabel.value}
							onChange={changeBudget}
						/>
						<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
							{budget.value.min.toLocaleString()}
							{' – '}
							{budget.value.max.toLocaleString()} {t('tokens')}
						</Text>
					</View>
				</If>
			</ShadPopoverContent>
		</ShadPopover>
	);
}
