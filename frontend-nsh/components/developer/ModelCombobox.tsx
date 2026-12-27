import {View, Text, Scroll} from 'nsh';
import {useEmit, onKeys, allKeys, each} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {HtmlDiv} from '../../ui/html';
import {ShadPopover, ShadPopoverTrigger, ShadButton, ShadPopoverContent, ShadInput} from '../../ui';
import {Check, ChevronsUpDown} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useDeveloperStore} from '../../stores/developerStore';
import {computed, ref, nextTick, watch} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function DeveloperModelCombobox(props: {models: string[]; modelValue: string; disabled?: boolean} & ComponentProps) {
	const emit = useEmit(props);
	const store = useMainStore();
	const developer = useDeveloperStore();
	const names = computed(() => new Map(developer.models.map(model => [model.id, model.display_name])));

	const open = ref(false);
	const query = ref('');
	const activeIndex = ref(0);
	const list = ref<HTMLElement | null>(null);

	const filtered = computed(() => {
		const needle = query.value.trim().toLowerCase();
		return needle ? props.models.filter(entry => `${displayName(entry)} ${entry}`.toLowerCase().includes(needle)) : props.models;
	});

	function displayName(entry: string) {
		return names.value.get(entry) ?? entry;
	}

	function scrollToActive() {
		nextTick(() => list.value?.querySelector(`[data-index="${activeIndex.value}"]`)?.scrollIntoView({block: 'nearest'}));
	}

	function move(step: number) {
		if (!filtered.value.length) return;
		activeIndex.value = (activeIndex.value + step + filtered.value.length) % filtered.value.length;
		scrollToActive();
	}

	function pick(entry: string) {
		emit('update:modelValue', entry);
		open.value = false;
	}

	function pickActive() {
		const entry = filtered.value[activeIndex.value];
		if (entry) pick(entry);
	}

	watch(query, () => {
		activeIndex.value = 0;
	});

	watch(open, isOpen => {
		if (!isOpen) return;
		query.value = '';
		activeIndex.value = Math.max(0, props.models.indexOf(props.modelValue));
		scrollToActive();
	});

	return (
		<ShadPopover
			open={open.value}
			onUpdateOpen={($value: any) => {
				open.value = $value;
			}}
		>
			<ShadPopoverTrigger asChild>
				<ShadButton
					class='w-full justify-between font-normal'
					variant='outline'
					role='combobox'
					disabled={props.disabled}
					accessibilityState={{expanded: open.value}}
				>
					<Text class={cx('shrink truncate', props.modelValue ? 'text-foreground' : 'text-muted-foreground')}>
						{props.modelValue ? displayName(props.modelValue) : store.getTranslation('developer.playground.pick_model')}
					</Text>
					<ChevronsUpDown class='ml-2 h-4 w-4 shrink-0 opacity-50' />
				</ShadButton>
			</ShadPopoverTrigger>
			<ShadPopoverContent class='w-(--reka-popover-trigger-width) p-0' align='start'>
				<View class='block border-b border-border p-2'>
					<ShadInput
						modelValue={query.value}
						onUpdateModelValue={($value: any) => {
							query.value = $value;
						}}
						autocomplete='off'
						placeholder={store.getTranslation('developer.model_search.placeholder')}
						accessibilityLabel={store.getTranslation('developer.model_search.placeholder')}
						onKeydown={allKeys(
							allKeys(
								onKeys('down.prevent', () => {
									move(1);
								}),
								onKeys('up.prevent', () => {
									move(-1);
								})
							),
							onKeys('enter.prevent', pickActive)
						)}
					/>
				</View>
				<Scroll
					keyboardShouldPersistTaps='handled'
					class='max-h-60'
					contentClass='block p-1'
					ref={(el: any) => {
						list.value = dom(el);
					}}
					role='listbox'
					web={{element: 'ul'}}
				>
					<Each of={each(filtered.value)} key={(entry, index) => entry}>
						{(entry, index) => (
							<HtmlDiv
								class={cx(
									'flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-foreground',
									index() === activeIndex.value ? 'bg-accent text-accent-foreground' : ''
								)}
								role='option'
								onMouseenter={() => {
									activeIndex.value = index();
								}}
								onClick={() => {
									pick(entry());
								}}
								accessibilityState={{selected: entry() === props.modelValue}}
							>
								<Check class={cx('h-4 w-4 shrink-0', entry() === props.modelValue ? 'opacity-100' : 'opacity-0')} />
								<View class='shrink block min-w-0'>
									<Text class={cx('block break-words')}>{displayName(entry())}</Text>
									<Text class={cx('block break-all font-mono text-xs text-muted-foreground')}>{entry()}</Text>
								</View>
							</HtmlDiv>
						)}
					</Each>
					<If when={!filtered.value.length}>
						<Text class='px-2 py-6 text-center text-sm text-muted-foreground' web={{element: 'li'}}>
							{store.getTranslation('developer.model_search.empty')}
						</Text>
					</If>
				</Scroll>
			</ShadPopoverContent>
		</ShadPopover>
	);
}
