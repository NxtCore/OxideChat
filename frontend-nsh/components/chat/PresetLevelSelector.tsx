import {View, Text} from 'nsh';
import {css, each} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {HtmlButton, HtmlDiv} from '../../ui/html';
import {ShadPopover, ShadPopoverTrigger, ShadPopoverContent} from '../../ui';
import {ChevronDown, RotateCcw} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useBudgetStore} from '../../stores/budgetStore';
import {useChatStore} from '../../stores/chatStore';
import {useModelStore} from '../../stores/modelStore';
import type {PresetLevelResponse} from '../../../frontend/types/presets';
import {ref, computed, nextTick} from '../../lib/vue';
import {hasLevels, presetLevelLabel, isLevelUsable} from '../../../frontend/utils/presets';
import type {ComponentProps} from '../../lib/vue';

export default function ChatPresetLevelSelector(props: ComponentProps) {
	const THUMB = 32;

	const store = useMainStore();
	const chatStore = useChatStore();
	const budgetStore = useBudgetStore();
	const modelStore = useModelStore();
	const open = ref(false);
	const track = ref<HTMLElement | null>(null);
	const dragging = ref(false);

	const t = (key: string) => store.getTranslation(key);

	const preset = computed(() => (hasLevels(modelStore.selectedModel?.preset) ? modelStore.selectedModel!.preset! : null));
	const levels = computed(() => preset.value?.levels ?? []);
	const current = computed(() => modelStore.selectedModel?.level ?? null);
	const currentIndex = computed(() =>
		Math.max(
			levels.value.findIndex(level => level.key === current.value?.key),
			0
		)
	);
	const defaultKey = computed(() => {
		const key = preset.value?.default_level;
		const level = levels.value.find(candidate => candidate.key === key);
		return level && isUsable(level) ? level.key : null;
	});

	/** The percentage of the way at which a level is. */
	function position(index: number): number {
		return (index / Math.max(levels.value.length - 1, 1)) * 100;
	}

	function levelLabel(level: PresetLevelResponse) {
		return presetLevelLabel(level, store.getTranslation);
	}

	function problem(level: PresetLevelResponse): string | null {
		if (level.unavailable) return t(`presets.unavailable.${level.unavailable}`);
		if (budgetStore.isModelBlocked(level.model)) return budgetStore.blockedReasonText;
		return null;
	}

	function isUsable(level: PresetLevelResponse) {
		return isLevelUsable(level, budgetStore.isModelBlocked);
	}

	function select(key: string) {
		const level = levels.value.find(candidate => candidate.key === key);
		if (level && isUsable(level)) modelStore.setPresetLevel(key);
	}

	function nearestUsable(clientX: number): PresetLevelResponse | null {
		const rect = track.value?.getBoundingClientRect();
		if (!rect || levels.value.length < 2) return null;
		const ratio = Math.min(Math.max((clientX - rect.left - THUMB / 2) / (rect.width - THUMB), 0), 1);
		const target = ratio * (levels.value.length - 1);
		return (
			levels.value
				.map((level, index) => ({level, distance: Math.abs(index - target)}))
				.filter(({level}) => isUsable(level))
				.sort((a, b) => a.distance - b.distance)[0]?.level ?? null
		);
	}

	function onPointerDown(event: PointerEvent) {
		dragging.value = true;
		track.value?.setPointerCapture?.(event.pointerId);
		const level = nearestUsable(event.clientX);
		if (level) select(level.key);
	}

	function onPointerMove(event: PointerEvent) {
		if (!dragging.value) return;
		const level = nearestUsable(event.clientX);
		if (level) select(level.key);
	}

	function onKeydown(event: KeyboardEvent) {
		const step = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 0;
		if (!step) return;
		event.preventDefault();
		for (let index = currentIndex.value + step; index >= 0 && index < levels.value.length; index += step) {
			const level = levels.value[index];
			if (level && isUsable(level)) {
				select(level.key);
				nextTick(() => track.value?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
				return;
			}
		}
	}

	return (
		<If when={preset.value && current.value}>
			<ShadPopover
				open={open.value}
				onUpdateOpen={($value: any) => {
					open.value = $value;
				}}
			>
				<ShadPopoverTrigger asChild>
					<HtmlButton
						class='inline-flex h-8 min-w-0 items-center gap-1 rounded-full bg-muted/60 px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50'
						type='button'
						testID='composer-level'
						data-level={current.value.key}
						accessibilityLabel={`${t('chat.level.title')}: ${levelLabel(current.value)}`}
						disabled={chatStore.isStreaming}
					>
						<Text class='shrink max-w-28 truncate'>{levelLabel(current.value)}</Text>
						<ChevronDown class='h-3 w-3 text-muted-foreground' />
					</HtmlButton>
				</ShadPopoverTrigger>
				<ShadPopoverContent class='w-64 max-w-[calc(100vw-1rem)] rounded-2xl p-3' align='end' testID='composer-level-panel'>
					<View class='block relative px-6 text-center'>
						<Text class='truncate text-sm font-semibold text-foreground' testID='composer-level-title' web={{element: 'p'}}>
							{levelLabel(current.value)}
						</Text>
						<Text class='truncate text-xs text-muted-foreground' web={{element: 'p'}}>
							{current.value.model?.display_name ?? current.value.model_id}
						</Text>
						<If when={defaultKey.value && current.value.key !== defaultKey.value}>
							<HtmlButton
								class='absolute right-0 top-0 inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
								type='button'
								testID='composer-level-reset'
								accessibilityLabel={t('chat.level.reset')}
								accessibilityHint={t('chat.level.reset')}
								onClick={() => {
									select(defaultKey.value);
								}}
							>
								<RotateCcw class='h-3.5 w-3.5' accessibilityElementsHidden />
							</HtmlButton>
						</If>
					</View>
					<HtmlDiv
						class={cx('relative mt-3 h-8 cursor-pointer touch-none select-none rounded-full bg-muted')}
						ref={(el: any) => {
							track.value = dom(el);
						}}
						role='radiogroup'
						accessibilityLabel={t('chat.level.title')}
						onPointerdown={onPointerDown}
						onPointermove={onPointerMove}
						onPointerup={() => {
							dragging.value = false;
						}}
						onPointercancel={() => {
							dragging.value = false;
						}}
						onKeydown={onKeydown}
					>
						{/* As wide as the way of the thumb's middle, so that a position is a percentage: NSH has no `calc` of points and percent. */}
						<View class='block absolute inset-y-0 left-4 right-4'>
							<View
								class='block absolute inset-y-0 -left-4 -mr-4 rounded-full bg-foreground'
								style={css({right: `${100 - position(currentIndex.value)}%`})}
							/>
							<Each of={each(levels.value)} key={(level, index) => `dot-${level.key}`}>
								{(level, index) => (
									<View
										class={cx('block pointer-events-none absolute top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full', [
											index() <= currentIndex.value ? 'bg-background/60' : 'bg-muted-foreground/60',
											isUsable(level()) ? '' : 'opacity-30',
										])}
										style={css({left: `${position(index())}%`})}
									/>
								)}
							</Each>
							<Each of={each(levels.value)} key={(level, index) => level.key}>
								{(level, index) => (
									<HtmlButton
										class={cx(
											'absolute top-0 h-8 w-8 -translate-x-1/2 rounded-full transition-[left] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
											level().key === current.value.key ? 'border border-border bg-background shadow-md' : ''
										)}
										type='button'
										role='radio'
										testID='composer-level-option'
										data-level={level().key}
										accessibilityLabel={levelLabel(level())}
										tabindex={level().key === current.value.key ? 0 : -1}
										accessibilityHint={problem(level()) ?? levelLabel(level())}
										onPointerdown={onPointerDown}
										onPointerup={() => {
											dragging.value = false;
										}}
										onClick={() => {
											select(level().key);
										}}
										accessibilityState={{checked: level().key === current.value.key, disabled: !isUsable(level())}}
										style={css({left: `${position(index())}%`})}
									/>
								)}
							</Each>
						</View>
					</HtmlDiv>
					<If when={current.value.hint}>
						<Text class='mt-2.5 text-center text-xs text-muted-foreground' testID='composer-level-hint' web={{element: 'p'}}>
							{current.value.hint}
						</Text>
					</If>
				</ShadPopoverContent>
			</ShadPopover>
		</If>
	);
}
