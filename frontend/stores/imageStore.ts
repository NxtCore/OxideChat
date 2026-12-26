import {defineStore} from 'pinia';
import {IMAGE_RUNS_PAGE_SIZE} from '~/composables/api/images';
import {useBudgetStore} from '~/stores/budgetStore';
import type {ImageAction, ImageModel, ImageOutput, ImageRun, ImageRunRequest} from '~/types/images';

export const useImageStore = defineStore('images', {
	state: () => ({
		models: [] as ImageModel[],
		modelsLoaded: false,
		runs: [] as ImageRun[],
		hasMore: true,
		loading: false,
		loaded: false,
	}),
	getters: {
		running: state => state.runs.some(run => run.status === 'running'),
		/** The models that can do `action` with `references` pictures. A chat model needs none to change an SVG or draw it again: it has the code or the prompt. The few models made for SVGs come first, since they would drown among the chat models. */
		modelsFor: state => (action: ImageAction, output: ImageOutput, references = 0): ImageModel[] =>
			state.models
				.filter(
					({image}) =>
						image.actions.includes(action) &&
						image.outputs.includes(output) &&
						(image.max_references >= references || (image.writes_code && action !== 'vectorize'))
				)
				.sort((a, b) => Number(a.image.writes_code) - Number(b.image.writes_code)),
	},
	actions: {
		ensureModels(): Promise<void> {
			if (this.modelsLoaded) return Promise.resolve();
			return inflight('image-models', async () => {
				this.models = await imageModels();
				this.modelsLoaded = true;
			});
		},
		/** Loads the page after the runs held here, which are always the newest ones, so a deleted or new run shifts no page past one. */
		async loadMore() {
			if (this.loading || !this.hasMore) return;
			this.loading = true;
			try {
				const next = await imageRuns(Math.floor(this.runs.length / IMAGE_RUNS_PAGE_SIZE) + 1);
				const known = new Set(this.runs.map(run => run.id));
				this.runs.push(...next.items.filter(run => !known.has(run.id)));
				this.hasMore = next.has_more;
				this.loaded = true;
			} finally {
				this.loading = false;
			}
		},
		/** Loads the newest runs again, because a change to an image also changes its tile here. */
		async refresh() {
			const newest = await imageRuns(1);
			const ids = new Set(newest.items.map(run => run.id));
			this.runs = [...newest.items, ...this.runs.filter(run => !ids.has(run.id))];
			if (!this.loaded) Object.assign(this, {hasMore: newest.has_more, loaded: true});
		},
		async start(request: ImageRunRequest): Promise<ImageRun> {
			const run = await startImageRun(request);
			if (!request.source_id) this.runs.unshift(run);
			return run;
		},
		async refreshRunning() {
			const running = this.runs.filter(run => run.status === 'running');
			for (const run of await Promise.all(running.map(run => imageRun(run.id)))) {
				const index = this.runs.findIndex(known => known.id === run.id);
				if (index >= 0) this.runs[index] = run;
				if (run.status !== 'running') this.spent();
			}
		},
		/** Loads the user's budget again after a run, which may have used it up. */
		spent() {
			inflight('my-budget', () => useBudgetStore().fetchMyBudget()).catch(() => {});
		},
		async remove(id: string) {
			await deleteImageRun(id);
			this.runs = this.runs.filter(run => run.id !== id);
			await this.loadMore().catch(() => {});
		},
		/** The model for an action that sends `references` pictures: the given one if it can, else an image model, else the user's default or a favourite chat model. */
		modelFor(action: ImageAction, output: ImageOutput, preferred?: string, references = 0): ImageModel | undefined {
			const able = this.modelsFor(action, output, references).filter(model => !model.budget_blocked);
			const defaultKey = useMainStore().preferences?.effective_default_model_key;
			return (
				able.find(model => model.id === preferred) ??
				able.find(model => !model.image.writes_code) ??
				able.find(model => model.model_id === defaultKey) ??
				able.find(model => model.is_favorite) ??
				able[0]
			);
		},
	},
});
