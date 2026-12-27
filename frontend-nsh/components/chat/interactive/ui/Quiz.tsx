import {View, Text} from 'nsh';
import {css, unref, each} from '../../../../lib/vue';
import {cx} from '../../../../lib/utils';
import {HtmlButton} from '../../../../ui/html';
import {ShadButton} from '../../../../ui';
import {CheckCircle2, Lightbulb, RotateCcw, Sparkles, XCircle} from '../../../../lib/icons';
import {useMainStore} from '../../../../stores';
import {asNumber, autoStateKey, quizQuestion, type QuizQuestion, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

interface QuizState {
	answers: Record<string, number>;
	current: number;
	hints: Record<string, boolean>;
	finished: boolean;
}

export default function ChatInteractiveUiQuiz(props: {node: UiElementNode; path: string} & ComponentProps) {
	const store = useMainStore();
	const {host, str, array, bindKey} = useInteractiveUiNode(() => props.node);

	const stateKey = computed(() => bindKey.value || autoStateKey('quiz', props.path));

	const questions = computed<QuizQuestion[]>(() =>
		array('questions')
			.map(quizQuestion)
			.filter((q): q is QuizQuestion => q !== null)
	);

	const quizState = computed<QuizState>(() => {
		const raw = Object.hasOwn(host.state.value, stateKey.value) ? host.state.value[stateKey.value] : undefined;
		if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
			return {answers: {}, current: 0, hints: {}, finished: false};
		}
		const rec = raw as Record<string, unknown>;
		const answers: Record<string, number> = {};
		if (rec.answers && typeof rec.answers === 'object' && !Array.isArray(rec.answers)) {
			for (const [k, v] of Object.entries(rec.answers as Record<string, unknown>)) {
				if (typeof v === 'number' && Number.isFinite(v)) answers[k] = Math.trunc(v);
			}
		}
		const hints: Record<string, boolean> = {};
		if (rec.hints && typeof rec.hints === 'object' && !Array.isArray(rec.hints)) {
			for (const [k, v] of Object.entries(rec.hints as Record<string, unknown>)) {
				if (v === true) hints[k] = true;
			}
		}
		const current = Math.min(Math.max(0, Math.trunc(asNumber(rec.current, 0))), Math.max(0, questions.value.length - 1));
		return {answers, current, hints, finished: rec.finished === true};
	});

	const currentIndex = computed(() => quizState.value.current);
	const currentQuestion = computed(() => questions.value[currentIndex.value]);
	const selectedAnswer = computed(() => {
		const key = String(currentIndex.value);
		return Object.hasOwn(quizState.value.answers, key) ? quizState.value.answers[key] : undefined;
	});
	const isCurrentCorrect = computed(() => currentQuestion.value !== undefined && selectedAnswer.value === currentQuestion.value.answer);
	const hintVisible = computed(() => Boolean(quizState.value.hints[String(currentIndex.value)]));
	const answeredCount = computed(() => questions.value.filter((_, idx) => Object.hasOwn(quizState.value.answers, String(idx))).length);
	const progressPct = computed(() =>
		questions.value.length > 0 ? Math.round(((quizState.value.finished ? questions.value.length : answeredCount.value) / questions.value.length) * 100) : 0
	);

	const score = computed(() => questions.value.filter((q, idx) => quizState.value.answers[String(idx)] === q.answer).length);
	const scorePct = computed(() => (questions.value.length > 0 ? Math.round((score.value / questions.value.length) * 100) : 0));
	const missed = computed(() =>
		questions.value
			.map((q, idx) => ({q, idx, chosen: quizState.value.answers[String(idx)]}))
			.filter(item => item.chosen !== undefined && item.chosen !== item.q.answer)
	);

	function saveState(next: QuizState) {
		host.updateState({[stateKey.value]: next}, true);
	}

	function selectAnswer(idx: number) {
		if (selectedAnswer.value !== undefined) return;
		saveState({...quizState.value, answers: {...quizState.value.answers, [String(currentIndex.value)]: idx}});
	}

	function showHint() {
		saveState({...quizState.value, hints: {...quizState.value.hints, [String(currentIndex.value)]: true}});
	}

	function goTo(idx: number) {
		const clamped = Math.min(Math.max(0, idx), Math.max(0, questions.value.length - 1));
		saveState({...quizState.value, current: clamped, finished: false});
	}

	function finish() {
		saveState({...quizState.value, finished: true});
	}

	function retry() {
		saveState({answers: {}, current: 0, hints: {}, finished: false});
	}

	function explainMistakes() {
		if (host.disabled.value || missed.value.length === 0) return;
		const details = missed.value
			.map(item => {
				const picked = item.chosen !== undefined ? (item.q.options[item.chosen] ?? '') : '';
				const correct = item.q.options[item.q.answer] ?? '';
				return store.getTranslation('chat.interactive_ui.quiz_mistake', {question: item.q.question, picked, correct});
			})
			.join('\n');
		host.action({
			action: 'quiz_explain',
			label: store.getTranslation('chat.interactive_ui.quiz_explain_missed'),
			prompt: store.getTranslation('chat.interactive_ui.quiz_explain_prompt', {details}),
		});
	}

	function optionClass(idx: number): string {
		if (selectedAnswer.value === undefined) return 'border-border bg-background hover:bg-muted/50';
		if (currentQuestion.value && idx === currentQuestion.value.answer) return 'border-success bg-success/10';
		if (idx === selectedAnswer.value) return 'border-destructive bg-destructive/10';
		return 'border-border bg-background opacity-60';
	}

	function badgeClass(idx: number): string {
		if (selectedAnswer.value === undefined) return 'border-border text-muted-foreground';
		if (currentQuestion.value && idx === currentQuestion.value.answer) return 'border-success bg-success text-success-foreground';
		if (idx === selectedAnswer.value) return 'border-destructive bg-destructive text-destructive-foreground';
		return 'border-border text-muted-foreground';
	}

	return (
		<View class='shrink min-w-auto block space-y-3 rounded-lg border border-border bg-card p-4' testID='interactive-quiz'>
			<If
				when={questions.value.length === 0}
				else={
					<>
						<View class='block space-y-2'>
							<View class='flex items-center justify-between gap-2'>
								<If when={str('title')}>
									<Text class='shrink truncate text-sm font-semibold text-foreground' web={{element: 'p'}}>
										{str('title')}
									</Text>
								</If>
								<If when={!quizState.value.finished}>
									<Text class='min-w-auto ml-auto shrink-0 text-xs tabular-nums text-muted-foreground'>
										{store.getTranslation('chat.interactive_ui.quiz_question', {current: currentIndex.value + 1, total: questions.value.length})}
									</Text>
								</If>
							</View>
							<View class='block h-1.5 w-full overflow-hidden rounded-full bg-muted'>
								<View class='block h-full rounded-full bg-primary transition-all duration-200' style={css({width: `${progressPct.value}%`})} />
							</View>
						</View>
						<If
							when={quizState.value.finished}
							else={
								<If when={currentQuestion.value}>
									<View class='block space-y-3'>
										<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
											{currentQuestion.value.question}
										</Text>
										<View class='block space-y-2'>
											<Each of={each(currentQuestion.value.options)} key={(opt, idx) => idx}>
												{(opt, idx) => (
													<HtmlButton
														class={cx(
															'border-border flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm transition-colors disabled:cursor-default',
															optionClass(idx())
														)}
														type='button'
														disabled={selectedAnswer.value !== undefined}
														testID={`interactive-quiz-option-${idx()}`}
														onClick={() => {
															selectAnswer(idx());
														}}
													>
														<View
															class={cx(
																'border-border flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
																badgeClass(idx())
															)}
														>
															<Text class='shrink min-w-auto'>{String.fromCharCode(65 + idx())}</Text>
														</View>
														<Text class='min-w-0 flex-1 text-foreground'>{opt()}</Text>
														<If
															when={selectedAnswer.value !== undefined && idx() === currentQuestion.value.answer}
															else={
																<If when={selectedAnswer.value === idx() && idx() !== currentQuestion.value.answer}>
																	<XCircle class='h-4 w-4 shrink-0 text-destructive' />
																</If>
															}
														>
															<CheckCircle2 class='h-4 w-4 shrink-0 text-success' />
														</If>
													</HtmlButton>
												)}
											</Each>
										</View>
										<If when={currentQuestion.value.hint && selectedAnswer.value === undefined}>
											<View class='block space-y-1.5'>
												<Text>
													<HtmlButton
														class='inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground'
														type='button'
														onClick={showHint}
													>
														<Lightbulb class='h-3.5 w-3.5' />
														<Text class='shrink min-w-auto'>{store.getTranslation('chat.interactive_ui.quiz_show_hint')}</Text>
													</HtmlButton>
												</Text>
												<If when={hintVisible.value}>
													<Text class='rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-foreground' web={{element: 'p'}}>
														{currentQuestion.value.hint}
													</Text>
												</If>
											</View>
										</If>
										<If when={selectedAnswer.value !== undefined}>
											<View
												class={cx(
													'border-border block rounded-md border px-3 py-2 text-xs',
													isCurrentCorrect.value
														? 'border-success/30 bg-success/10 text-foreground'
														: 'border-destructive/30 bg-destructive/10 text-foreground'
												)}
											>
												<Text class={cx('font-semibold', isCurrentCorrect.value ? 'text-success' : 'text-destructive')} web={{element: 'p'}}>
													{isCurrentCorrect.value
														? store.getTranslation('chat.interactive_ui.quiz_correct')
														: store.getTranslation('chat.interactive_ui.quiz_incorrect')}
												</Text>
												<If when={currentQuestion.value.explanation}>
													<Text class='mt-1 text-foreground' web={{element: 'p'}}>
														{currentQuestion.value.explanation}
													</Text>
												</If>
											</View>
										</If>
										<View class='flex items-center justify-between gap-2 pt-1'>
											<ShadButton
												type='button'
												variant='outline'
												size='sm'
												disabled={currentIndex.value === 0}
												onClick={() => {
													goTo(currentIndex.value - 1);
												}}
											>
												<Text class='shrink min-w-auto'>{store.getTranslation('chat.interactive_ui.quiz_previous')}</Text>
											</ShadButton>
											<If
												when={currentIndex.value < questions.value.length - 1}
												else={
													<ShadButton
														type='button'
														size='sm'
														disabled={selectedAnswer.value === undefined}
														testID='interactive-quiz-finish'
														onClick={finish}
													>
														<Text class='shrink min-w-auto'>{store.getTranslation('chat.interactive_ui.quiz_finish')}</Text>
													</ShadButton>
												}
											>
												<ShadButton
													type='button'
													size='sm'
													disabled={selectedAnswer.value === undefined}
													testID='interactive-quiz-next'
													onClick={() => {
														goTo(currentIndex.value + 1);
													}}
												>
													<Text class='shrink min-w-auto'>{store.getTranslation('chat.interactive_ui.quiz_next')}</Text>
												</ShadButton>
											</If>
										</View>
									</View>
								</If>
							}
						>
							<View class='block space-y-4 py-2'>
								<View class='block space-y-1 text-center'>
									<Text
										class={cx('text-2xl font-semibold tracking-tight tabular-nums text-foreground')}
										testID='interactive-quiz-score'
										web={{element: 'p'}}
									>
										{store.getTranslation('chat.interactive_ui.quiz_score', {score: score.value, total: questions.value.length})}
									</Text>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{scorePct.value}
										{'%'}
									</Text>
								</View>
								<View class='block h-2.5 w-full overflow-hidden rounded-full bg-muted'>
									<View
										class={cx(
											'block h-full rounded-full transition-all duration-300',
											scorePct.value >= 70 ? 'bg-success' : scorePct.value >= 40 ? 'bg-warning' : 'bg-destructive'
										)}
										style={css({width: `${scorePct.value}%`})}
									/>
								</View>
								<View class='flex flex-wrap items-center justify-center gap-2'>
									<ShadButton type='button' variant='outline' size='sm' testID='interactive-quiz-retry' onClick={retry}>
										<RotateCcw class='h-3.5 w-3.5' />
										<Text class='shrink min-w-auto'>{store.getTranslation('chat.interactive_ui.quiz_retry')}</Text>
									</ShadButton>
									<If when={missed.value.length > 0}>
										<ShadButton
											type='button'
											size='sm'
											disabled={unref(host).disabled.value}
											testID='interactive-quiz-explain'
											onClick={explainMistakes}
										>
											<Sparkles class='h-3.5 w-3.5' />
											<Text class='shrink min-w-auto'>{store.getTranslation('chat.interactive_ui.quiz_explain_missed')}</Text>
										</ShadButton>
									</If>
								</View>
							</View>
						</If>
					</>
				}
			>
				<Text class='py-4 text-center text-xs text-muted-foreground'>{store.getTranslation('chat.interactive_ui.no_data')}</Text>
			</If>
		</View>
	);
}
