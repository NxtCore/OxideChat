import {View, Text} from 'nsh';
import {onKeys, allKeys} from '../../../../lib/vue';
import {cx} from '../../../../lib/utils';
import {HtmlDiv} from '../../../../ui/html';
import {ShadButton} from '../../../../ui';
import {ChevronLeft, ChevronRight, RotateCcw, Shuffle} from '../../../../lib/icons';
import {useMainStore} from '../../../../stores';
import {asNumber, asString, autoStateKey, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed, ref} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

interface Flashcard {
	front: string;
	back: string;
}

interface FlashcardsState {
	index: number;
	status: Record<string, 'known' | 'review'>;
	order: number[];
}

export default function ChatInteractiveUiFlashcards(props: {node: UiElementNode; path: string} & ComponentProps) {
	const store = useMainStore();
	const {host, str, array, bindKey} = useInteractiveUiNode(() => props.node);

	const stateKey = computed(() => bindKey.value || autoStateKey('cards', props.path));
	const flipped = ref(false);
	const reviewOnly = ref(false);

	const cards = computed<Flashcard[]>(() =>
		array('cards')
			.map(card => {
				if (!card || typeof card !== 'object' || Array.isArray(card)) return null;
				const rec = card as Record<string, unknown>;
				const front = asString(rec.front) || asString(rec.question) || asString(rec.term);
				const back = asString(rec.back) || asString(rec.answer) || asString(rec.definition);
				return front || back ? {front, back} : null;
			})
			.filter((c): c is Flashcard => c !== null)
	);

	const deckState = computed<FlashcardsState>(() => {
		const raw = Object.hasOwn(host.state.value, stateKey.value) ? host.state.value[stateKey.value] : undefined;
		const defaultOrder = cards.value.map((_, idx) => idx);
		if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
			return {index: 0, status: {}, order: defaultOrder};
		}
		const rec = raw as Record<string, unknown>;
		const status: Record<string, 'known' | 'review'> = {};
		if (rec.status && typeof rec.status === 'object' && !Array.isArray(rec.status)) {
			for (const [k, v] of Object.entries(rec.status as Record<string, unknown>)) {
				if (v === 'known' || v === 'review') status[k] = v;
			}
		}
		const rawOrder = Array.isArray(rec.order) ? rec.order.map(v => Math.trunc(asNumber(v, -1))) : [];
		const seen = new Set<number>();
		const order = rawOrder.filter(i => {
			if (i < 0 || i >= cards.value.length || seen.has(i)) return false;
			seen.add(i);
			return true;
		});
		for (let i = 0; i < cards.value.length; i++) {
			if (!seen.has(i)) order.push(i);
		}
		const index = Math.max(0, Math.trunc(asNumber(rec.index, 0)));
		return {index, status, order};
	});

	const knownCount = computed(() => cards.value.filter((_, idx) => deckState.value.status[String(idx)] === 'known').length);
	const reviewCount = computed(() => cards.value.filter((_, idx) => deckState.value.status[String(idx)] === 'review').length);
	const allKnown = computed(() => cards.value.length > 0 && knownCount.value === cards.value.length);

	const deckIndices = computed(() => {
		const ordered = deckState.value.order;
		if (!reviewOnly.value) return ordered;
		const filtered = ordered.filter(i => deckState.value.status[String(i)] === 'review');
		return filtered.length > 0 ? filtered : ordered;
	});

	const activePos = computed(() => (deckIndices.value.length > 0 ? deckState.value.index % deckIndices.value.length : 0));
	const currentCardIndex = computed(() => deckIndices.value[activePos.value]);
	const currentCard = computed(() => (currentCardIndex.value !== undefined ? cards.value[currentCardIndex.value] : undefined));

	function saveState(next: FlashcardsState) {
		host.updateState({[stateKey.value]: next}, true);
	}

	function step(delta: number) {
		const len = deckIndices.value.length;
		if (len === 0) return;
		flipped.value = false;
		saveState({...deckState.value, index: (activePos.value + delta + len) % len});
	}

	function mark(value: 'known' | 'review') {
		const idx = currentCardIndex.value;
		if (idx === undefined) return;
		const nextStatus = {...deckState.value.status, [String(idx)]: value};
		const remainingReview = reviewOnly.value ? deckState.value.order.filter(i => nextStatus[String(i)] === 'review') : [];
		if (reviewOnly.value && remainingReview.length === 0) {
			reviewOnly.value = false;
		}
		const nextLen = reviewOnly.value ? remainingReview.length : deckState.value.order.length;
		const nextIndex = nextLen > 0 ? (activePos.value + 1) % nextLen : 0;
		flipped.value = false;
		saveState({...deckState.value, status: nextStatus, index: nextIndex});
	}

	function shuffle() {
		const order = [...cards.value.map((_, i) => i)];
		for (let i = order.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[order[i], order[j]] = [order[j]!, order[i]!];
		}
		flipped.value = false;
		saveState({...deckState.value, order, index: 0});
	}

	function toggleReviewOnly() {
		reviewOnly.value = !reviewOnly.value;
		flipped.value = false;
		saveState({...deckState.value, index: 0});
	}

	function resetDeck() {
		reviewOnly.value = false;
		flipped.value = false;
		saveState({index: 0, status: {}, order: cards.value.map((_, i) => i)});
	}

	return (
		<View class='shrink min-w-auto block space-y-3 rounded-lg border border-border bg-card p-4' testID='interactive-flashcards'>
			<If
				when={cards.value.length === 0}
				else={
					<>
						<View class='flex flex-wrap items-center justify-between gap-2'>
							<View class='shrink flex min-w-0 items-center gap-2'>
								<If when={str('title')}>
									<Text class='shrink truncate text-sm font-semibold text-foreground' web={{element: 'p'}}>
										{str('title')}
									</Text>
								</If>
								<Text class='min-w-auto shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground'>
									{store.getTranslation('chat.interactive_ui.flashcards_known_count', {known: knownCount.value, total: cards.value.length})}
								</Text>
							</View>
							<View class='shrink min-w-auto flex items-center gap-1'>
								<If when={reviewCount.value > 0 || reviewOnly.value}>
									<ShadButton class='h-7 px-2 text-xs' type='button' variant='ghost' size='sm' onClick={toggleReviewOnly}>
										<Text class='shrink min-w-auto'>
											{reviewOnly.value
												? store.getTranslation('chat.interactive_ui.flashcards_all_cards')
												: store.getTranslation('chat.interactive_ui.flashcards_review_only')}
										</Text>
									</ShadButton>
								</If>
								<ShadButton
									class='h-7 w-7'
									type='button'
									variant='ghost'
									size='icon'
									accessibilityHint={store.getTranslation('chat.interactive_ui.flashcards_shuffle')}
									accessibilityLabel={store.getTranslation('chat.interactive_ui.flashcards_shuffle')}
									onClick={shuffle}
								>
									<Shuffle class='h-3.5 w-3.5' />
								</ShadButton>
								<ShadButton
									class='h-7 w-7'
									type='button'
									variant='ghost'
									size='icon'
									accessibilityHint={store.getTranslation('chat.interactive_ui.reset')}
									accessibilityLabel={store.getTranslation('chat.interactive_ui.reset')}
									onClick={resetDeck}
								>
									<RotateCcw class='h-3.5 w-3.5' />
								</ShadButton>
							</View>
						</View>
						<If when={allKnown.value}>
							<Text class='rounded-lg border border-success/30 bg-success/10 px-3.5 py-2.5 text-center text-xs font-medium text-success'>
								{store.getTranslation('chat.interactive_ui.flashcards_done')}
							</Text>
						</If>
						<If when={currentCard.value}>
							<HtmlDiv
								class={cx(
									'border-border flex min-h-36 cursor-pointer flex-col items-center justify-center rounded-lg border px-5 py-6 text-center transition-colors select-none',
									flipped.value ? 'border-primary/40 bg-primary/5' : 'border-border bg-muted/30 hover:bg-muted/50'
								)}
								role='button'
								testID='interactive-flashcard-surface'
								onClick={() => {
									flipped.value = !flipped.value;
								}}
								onKeydown={allKeys(
									onKeys('enter.prevent', () => {
										flipped.value = !flipped.value;
									}),
									onKeys('space.prevent', () => {
										flipped.value = !flipped.value;
									})
								)}
							>
								<Text
									class={cx('shrink mb-2 rounded-full bg-background px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground')}
								>
									{flipped.value
										? store.getTranslation('chat.interactive_ui.flashcards_back')
										: store.getTranslation('chat.interactive_ui.flashcards_front')}
								</Text>
								<Text class='shrink max-w-xl text-base font-medium text-foreground' web={{element: 'p'}}>
									{flipped.value ? currentCard.value.back : currentCard.value.front}
								</Text>
								<Text class='shrink mt-3 text-[11px] text-muted-foreground'>{store.getTranslation('chat.interactive_ui.flashcards_flip_hint')}</Text>
							</HtmlDiv>
						</If>
						<View class='flex flex-wrap items-center justify-between gap-2'>
							<ShadButton
								class='h-8 w-8'
								type='button'
								variant='outline'
								size='icon'
								disabled={deckIndices.value.length <= 1}
								onClick={() => {
									step(-1);
								}}
							>
								<ChevronLeft class='h-4 w-4' />
							</ShadButton>
							<View class='shrink min-w-auto flex items-center gap-2'>
								<ShadButton
									type='button'
									variant='outline'
									size='sm'
									testID='interactive-flashcard-review'
									onClick={() => {
										mark('review');
									}}
								>
									<Text class='shrink min-w-auto'>{store.getTranslation('chat.interactive_ui.flashcards_review')}</Text>
								</ShadButton>
								<ShadButton
									type='button'
									size='sm'
									testID='interactive-flashcard-known'
									onClick={() => {
										mark('known');
									}}
								>
									<Text class='shrink min-w-auto'>{store.getTranslation('chat.interactive_ui.flashcards_known')}</Text>
								</ShadButton>
							</View>
							<View class='shrink min-w-auto flex items-center gap-2'>
								<Text class='shrink min-w-auto text-xs tabular-nums text-muted-foreground'>
									{activePos.value + 1}
									{' / '}
									{deckIndices.value.length}
								</Text>
								<ShadButton
									class='h-8 w-8'
									type='button'
									variant='outline'
									size='icon'
									disabled={deckIndices.value.length <= 1}
									onClick={() => {
										step(1);
									}}
								>
									<ChevronRight class='h-4 w-4' />
								</ShadButton>
							</View>
						</View>
					</>
				}
			>
				<Text class='py-4 text-center text-xs text-muted-foreground'>{store.getTranslation('chat.interactive_ui.no_data')}</Text>
			</If>
		</View>
	);
}
