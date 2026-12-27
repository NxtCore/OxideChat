import {View, Text} from 'nsh';
import {allKeys, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {ShadSelect, ShadSelectTrigger, ShadSelectContent, ShadSelectGroup, ShadSelectItem, ShadButton, ShadSelectValue, ShadInput} from '../../ui';
import {Brain} from '../../lib/icons';
import {useModelStore} from '../../stores/modelStore';
import {useMainStore} from '../../stores';
import {cn} from '../../lib/utils';
import {ShadPopover as Popover, ShadPopoverTrigger as PopoverTrigger, ShadPopoverContent as PopoverContent} from '../../ui';
import {ShadSlider as Slider} from '../../ui';
import {ref, computed, onMounted, watch} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatReasoningSelector(
	props: {
		class?: string;
	} & ComponentProps
) {
	const store = useMainStore();

	const modelStore = useModelStore();

	const effortLevel = ref('');
	const tokenBudget = ref<number | undefined>(undefined);
	const tempTokenInput = ref<number | undefined>(undefined);

	const sliderValue = computed({
		get: () => [tokenBudget.value || minTokens.value],
		set: val => {
			// Handled in handleSliderChange
		},
	});

	const isTokenBudget = computed(() => {
		const capabilities = modelStore.selectedModel?.capabilities || [];
		return capabilities.some(cap => cap.startsWith('REASONING_BUDGET_TOKENS_'));
	});

	const availableEffortLevels = computed(() => {
		const capabilities = modelStore.selectedModel?.capabilities || [];
		const efforts = ['NONE', 'MINIMAL', 'LOW', 'MEDIUM', 'HIGH', 'XHIGH'];
		return efforts.filter(effort => capabilities.includes(`REASONING_EFFORT_${effort}`));
	});

	const effortLabels = computed(() => {
		return availableEffortLevels.value.map(effort => {
			switch (effort) {
				case 'NONE':
					return store.getTranslation('chat.reasoning_selector.none');
				case 'MINIMAL':
					return store.getTranslation('chat.reasoning_selector.minimal');
				case 'LOW':
					return store.getTranslation('chat.reasoning_selector.low');
				case 'MEDIUM':
					return store.getTranslation('chat.reasoning_selector.medium');
				case 'HIGH':
					return store.getTranslation('chat.reasoning_selector.high');
				case 'XHIGH':
					return store.getTranslation('chat.reasoning_selector.extra_high');
				default:
					return effort;
			}
		});
	});

	const tokenBudgetRange = computed(() => {
		const capabilities = modelStore.selectedModel?.capabilities || [];

		for (const cap of capabilities) {
			const match = cap.match(/REASONING_BUDGET_TOKENS_(\d+)_(\d+)/);
			if (match) {
				return {
					min: parseInt(match[1] || '0'),
					max: parseInt(match[2] || '0'),
				};
			}
		}

		return {min: 1024, max: 32768};
	});

	const minTokens = computed(() => tokenBudgetRange.value.min);
	const maxTokens = computed(() => tokenBudgetRange.value.max);

	const displayLabel = computed(() => {
		const labels: string[] = [];

		if (effortLevel.value && effortLevel.value !== 'NONE') {
			const index = availableEffortLevels.value.indexOf(effortLevel.value);
			labels.push(effortLabels.value[index] || store.getTranslation('chat.reasoning_selector.medium'));
		}

		if (isTokenBudget.value && tokenBudget.value) {
			labels.push(`${Math.round(tokenBudget.value / 1024)}K ${store.getTranslation('chat.reasoning_selector.tokens')}`);
		}

		if (labels.length > 0) {
			return labels.join(' / ');
		}

		return store.getTranslation('chat.reasoning_selector.disabled');
	});

	onMounted(() => {
		syncFromStore();
	});

	function syncFromStore() {
		const currentEffort = modelStore.reasoningEffort;
		if (currentEffort) {
			const upperEffort = currentEffort.toUpperCase().replace(/-/g, '_');
			if (availableEffortLevels.value.includes(upperEffort)) {
				effortLevel.value = upperEffort;
			}
		} else {
			effortLevel.value = '';
		}

		if (modelStore.reasoningBudget !== null) {
			tokenBudget.value = modelStore.reasoningBudget;
			tempTokenInput.value = modelStore.reasoningBudget;
		} else {
			tokenBudget.value = undefined;
			tempTokenInput.value = undefined;
		}
	}

	// Keep UI in sync when the store changes
	watch(
		() => [modelStore.reasoningEffort, modelStore.reasoningBudget],
		() => {
			syncFromStore();
		}
	);

	// When available effort levels change (model switch), ensure the selected UI value is valid
	watch(availableEffortLevels, newV => {
		if (effortLevel.value && !newV.includes(effortLevel.value)) {
			effortLevel.value = '';
		}
	});

	function handleEffortChange(value: any) {
		const effortStr = value ? String(value) : '';
		const effort = effortStr ? effortStr.toLowerCase().replace(/_/g, '-') : null;
		modelStore.setReasoningEffort(effort);
	}

	function handleSliderChange(val: number[] | undefined) {
		if (val && val.length > 0) {
			const newValue = val[0];
			if (newValue !== undefined) {
				tokenBudget.value = newValue;
				tempTokenInput.value = newValue;
				modelStore.setReasoningEffort(newValue.toString(), true);
			}
		}
	}

	function handleInputChange() {
		if (tempTokenInput.value !== undefined) {
			let val = tempTokenInput.value;
			if (val < minTokens.value) val = minTokens.value;
			if (val > maxTokens.value) val = maxTokens.value;

			tokenBudget.value = val;
			modelStore.setReasoningEffort(val.toString(), true);
		} else {
			resetToDisabled();
		}
	}

	function resetToDisabled() {
		tokenBudget.value = undefined;
		tempTokenInput.value = undefined;
		modelStore.setReasoningEffort(null, true);
	}

	return (
		<If
			when={!isTokenBudget.value}
			else={
				<View class={cx('shrink min-w-auto block space-y-2', props.class)}>
					<Popover>
						<PopoverTrigger asChild>
							<ShadButton
								class={cx(
									cn(
										'w-auto justify-between font-normal',
										props.class,
										tokenBudget.value || (effortLevel.value && effortLevel.value !== 'NONE')
											? 'text-primary border-primary/50'
											: 'text-muted-foreground'
									)
								)}
								variant='outline'
								testID='reasoning-selector'
							>
								<View class='shrink min-w-auto flex items-center gap-2'>
									<Brain class='h-4 w-4' />
									<If
										when={tokenBudget.value || (effortLevel.value && effortLevel.value !== 'NONE')}
										else={<Text class='shrink min-w-auto text-xs'>{store.getTranslation('chat.reasoning_selector.disabled')}</Text>}
									>
										<Text class='shrink min-w-auto text-xs font-medium'>{displayLabel.value}</Text>
									</If>
								</View>
							</ShadButton>
						</PopoverTrigger>
						<PopoverContent class='w-80'>
							<View class='block space-y-4'>
								<If when={availableEffortLevels.value.length > 0}>
									<ShadSelect
										modelValue={effortLevel.value}
										onUpdateModelValue={allKeys(($value: any) => {
											effortLevel.value = $value;
										}, handleEffortChange)}
										disabled={availableEffortLevels.value.length < 2}
									>
										<ShadSelectTrigger>
											<Brain class='h-4 w-4' />
											<ShadSelectValue placeholder={store.getTranslation('chat.reasoning_selector.disabled')} />
										</ShadSelectTrigger>
										<ShadSelectContent>
											<ShadSelectGroup>
												<Each of={each(effortLabels.value)} key={(label, index) => availableEffortLevels.value[index]}>
													{(label, index) => (
														<ShadSelectItem value={availableEffortLevels.value[index()]}>
															<Text>{label()}</Text>
														</ShadSelectItem>
													)}
												</Each>
											</ShadSelectGroup>
										</ShadSelectContent>
									</ShadSelect>
								</If>
								<View class='flex justify-between items-center'>
									<Text class='shrink min-w-auto font-medium leading-none' role='header' accessibilityLevel={4}>
										{store.getTranslation('chat.reasoning_selector.token_limit')}
									</Text>
									<Text class='shrink min-w-auto text-xs text-muted-foreground'>
										{minTokens.value}
										{'-'}
										{maxTokens.value}
									</Text>
								</View>
								<View class='block pt-2'>
									<Slider
										modelValue={sliderValue.value}
										onUpdateModelValue={allKeys(($value: any) => {
											sliderValue.value = $value;
										}, handleSliderChange)}
										min={minTokens.value}
										max={maxTokens.value}
										step={1024}
									/>
								</View>
								<View class='flex items-center gap-2'>
									<ShadInput
										class='h-8'
										modelValue={tempTokenInput.value}
										onUpdateModelValue={($value: any) => {
											tempTokenInput.value = $value === '' ? '' : Number($value);
										}}
										type='number'
										min={minTokens.value}
										max={maxTokens.value}
										placeholder={store.getTranslation('chat.reasoning_selector.disabled')}
										onInput={handleInputChange}
									/>
									<ShadButton class='h-8 px-2 text-muted-foreground hover:text-foreground' variant='ghost' size='sm' onClick={resetToDisabled}>
										<Text class='shrink min-w-auto'>{store.getTranslation('chat.reasoning_selector.disabled')}</Text>
									</ShadButton>
								</View>
							</View>
						</PopoverContent>
					</Popover>
				</View>
			}
		>
			<View class={cx('shrink min-w-auto block space-y-2', props.class)}>
				<ShadSelect
					modelValue={effortLevel.value}
					onUpdateModelValue={allKeys(($value: any) => {
						effortLevel.value = $value;
					}, handleEffortChange)}
					disabled={modelStore.isReasoningRequired}
				>
					<ShadSelectTrigger
						class={cx(
							cn(
								'w-auto',
								props.class,
								modelStore.reasoningEffort && modelStore.reasoningEffort !== 'none' ? 'text-primary border-primary/50' : 'text-muted-foreground'
							)
						)}
						testID='reasoning-selector'
					>
						<Brain class='h-4 w-4' />
						<Text class='shrink min-w-auto text-xs font-medium'>{displayLabel.value}</Text>
					</ShadSelectTrigger>
					<ShadSelectContent>
						<ShadSelectGroup>
							<Each of={each(effortLabels.value)} key={(label, index) => availableEffortLevels.value[index]}>
								{(label, index) => (
									<ShadSelectItem value={availableEffortLevels.value[index()]}>
										<Text>{label()}</Text>
									</ShadSelectItem>
								)}
							</Each>
						</ShadSelectGroup>
					</ShadSelectContent>
				</ShadSelect>
			</View>
		</If>
	);
}
