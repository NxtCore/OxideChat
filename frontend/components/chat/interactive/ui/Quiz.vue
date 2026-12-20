<template>
	<div class="space-y-3 rounded-lg border border-border bg-card p-4" data-testid="interactive-quiz">
		<div v-if="questions.length === 0" class="py-4 text-center text-xs text-muted-foreground">
			{{ store.getTranslation('chat.interactive_ui.no_data') }}
		</div>

		<template v-else>
			<div class="space-y-2">
				<div class="flex items-center justify-between gap-2">
					<p v-if="str('title')" class="truncate text-sm font-semibold text-foreground">{{ str('title') }}</p>
					<span v-if="!quizState.finished" class="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
						{{ store.getTranslation('chat.interactive_ui.quiz_question', {current: currentIndex + 1, total: questions.length}) }}
					</span>
				</div>
				<div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
					<div class="h-full rounded-full bg-primary transition-all duration-200" :style="{width: `${progressPct}%`}" />
				</div>
			</div>

			<div v-if="quizState.finished" class="space-y-4 py-2">
				<div class="space-y-1 text-center">
					<p class="text-2xl font-semibold tracking-tight tabular-nums text-foreground" data-testid="interactive-quiz-score">
						{{ store.getTranslation('chat.interactive_ui.quiz_score', {score, total: questions.length}) }}
					</p>
					<p class="text-xs text-muted-foreground">{{ scorePct }}%</p>
				</div>
				<div class="h-2.5 w-full overflow-hidden rounded-full bg-muted">
					<div
						class="h-full rounded-full transition-all duration-300"
						:class="scorePct >= 70 ? 'bg-success' : scorePct >= 40 ? 'bg-warning' : 'bg-destructive'"
						:style="{width: `${scorePct}%`}"
					/>
				</div>
				<div class="flex flex-wrap items-center justify-center gap-2">
					<ShadButton type="button" variant="outline" size="sm" data-testid="interactive-quiz-retry" @click="retry">
						<RotateCcw class="h-3.5 w-3.5" />
						{{ store.getTranslation('chat.interactive_ui.quiz_retry') }}
					</ShadButton>
					<ShadButton v-if="missed.length > 0" type="button" size="sm" :disabled="host.disabled.value" data-testid="interactive-quiz-explain" @click="explainMistakes">
						<Sparkles class="h-3.5 w-3.5" />
						{{ store.getTranslation('chat.interactive_ui.quiz_explain_missed') }}
					</ShadButton>
				</div>
			</div>

			<div v-else-if="currentQuestion" class="space-y-3">
				<p class="text-sm font-medium text-foreground">{{ currentQuestion.question }}</p>

				<div class="space-y-2">
					<button
						v-for="(opt, idx) in currentQuestion.options"
						:key="idx"
						type="button"
						:disabled="selectedAnswer !== undefined"
						class="flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm transition-colors disabled:cursor-default"
						:class="optionClass(idx)"
						:data-testid="`interactive-quiz-option-${idx}`"
						@click="selectAnswer(idx)"
					>
						<span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold" :class="badgeClass(idx)">
							{{ String.fromCharCode(65 + idx) }}
						</span>
						<span class="min-w-0 flex-1 text-foreground">{{ opt }}</span>
						<CheckCircle2 v-if="selectedAnswer !== undefined && idx === currentQuestion.answer" class="h-4 w-4 shrink-0 text-success" />
						<XCircle v-else-if="selectedAnswer === idx && idx !== currentQuestion.answer" class="h-4 w-4 shrink-0 text-destructive" />
					</button>
				</div>

				<div v-if="currentQuestion.hint && selectedAnswer === undefined" class="space-y-1.5">
					<button
						type="button"
						class="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
						@click="showHint"
					>
						<Lightbulb class="h-3.5 w-3.5" />
						{{ store.getTranslation('chat.interactive_ui.quiz_show_hint') }}
					</button>
					<p v-if="hintVisible" class="rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-foreground">
						{{ currentQuestion.hint }}
					</p>
				</div>

				<div
					v-if="selectedAnswer !== undefined"
					class="rounded-md border px-3 py-2 text-xs"
					:class="isCurrentCorrect ? 'border-success/30 bg-success/10 text-foreground' : 'border-destructive/30 bg-destructive/10 text-foreground'"
				>
					<p class="font-semibold" :class="isCurrentCorrect ? 'text-success' : 'text-destructive'">
						{{ isCurrentCorrect ? store.getTranslation('chat.interactive_ui.quiz_correct') : store.getTranslation('chat.interactive_ui.quiz_incorrect') }}
					</p>
					<p v-if="currentQuestion.explanation" class="mt-1 text-foreground">{{ currentQuestion.explanation }}</p>
				</div>

				<div class="flex items-center justify-between gap-2 pt-1">
					<ShadButton type="button" variant="outline" size="sm" :disabled="currentIndex === 0" @click="goTo(currentIndex - 1)">
						{{ store.getTranslation('chat.interactive_ui.quiz_previous') }}
					</ShadButton>
					<ShadButton
						v-if="currentIndex < questions.length - 1"
						type="button"
						size="sm"
						:disabled="selectedAnswer === undefined"
						data-testid="interactive-quiz-next"
						@click="goTo(currentIndex + 1)"
					>
						{{ store.getTranslation('chat.interactive_ui.quiz_next') }}
					</ShadButton>
					<ShadButton v-else type="button" size="sm" :disabled="selectedAnswer === undefined" data-testid="interactive-quiz-finish" @click="finish">
						{{ store.getTranslation('chat.interactive_ui.quiz_finish') }}
					</ShadButton>
				</div>
			</div>
		</template>
	</div>
</template>

<script setup lang="ts">
import {CheckCircle2, Lightbulb, RotateCcw, Sparkles, XCircle} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {asNumber, asString, autoStateKey, type UiElementNode} from '~/utils/interactiveUi';

interface QuizQuestion {
	question: string;
	options: string[];
	answer: number;
	hint?: string;
	explanation?: string;
}

interface QuizState {
	answers: Record<string, number>;
	current: number;
	hints: Record<string, boolean>;
	finished: boolean;
}

const props = defineProps<{node: UiElementNode; path: string}>();
const store = useMainStore();
const {host, str, array, bindKey} = useInteractiveUiNode(() => props.node);

const stateKey = computed(() => bindKey.value || autoStateKey('quiz', props.path));

const questions = computed<QuizQuestion[]>(() =>
	array('questions')
		.map(q => {
			if (!q || typeof q !== 'object' || Array.isArray(q)) return null;
			const rec = q as Record<string, unknown>;
			const question = asString(rec.question);
			const options = Array.isArray(rec.options) ? rec.options.map(o => asString(o)).filter(Boolean) : [];
			if (!question || options.length === 0) return null;
			const rawAnswer = rec.answer;
			let answer = typeof rawAnswer === 'string' ? options.findIndex(o => o === rawAnswer) : Math.trunc(asNumber(rawAnswer, 0));
			if (answer < 0 || answer >= options.length) answer = 0;
			const hint = asString(rec.hint) || undefined;
			const explanation = asString(rec.explanation) || undefined;
			return {question, options, answer, hint, explanation};
		})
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
const progressPct = computed(() => (questions.value.length > 0 ? Math.round(((quizState.value.finished ? questions.value.length : answeredCount.value) / questions.value.length) * 100) : 0));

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
			return `- ${item.q.question} (answered: "${picked}", correct: "${correct}")`;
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
</script>
