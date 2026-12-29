import {inflight, sessionEpoch} from '../../legacy/utils/inflight';
import {imageModels, imageRuns, startImageRun, imageRun, deleteImageRun} from '../composables/api/images';
import {withNewestRuns} from '../../legacy/utils/imageRuns';
import {useMainStore} from './';
import {defineStore} from '../lib/pinia';
import {IMAGE_RUNS_PAGE_SIZE} from '../composables/api/images';
import {useBudgetStore} from './budgetStore';
import type {ImageAction, ImageModel, ImageOutput, ImageRun, ImageRunRequest} from '../../legacy/types/images';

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
		modelsFor:
			state =>
			(action: ImageAction, output: ImageOutput, references = 0): ImageModel[] =>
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
				const myEpoch = sessionEpoch();
				const models = await imageModels();
				if (myEpoch !== sessionEpoch()) return;
				this.models = models;
				this.modelsLoaded = true;
			});
		},
		async loadMore() {
			if (this.loading || !this.hasMore) return;
			const epoch = sessionEpoch();
			this.loading = true;
			try {
				const next = await imageRuns(this.runs.at(-1));
				if (epoch !== sessionEpoch()) return;
				const known = new Set(this.runs.map(run => run.id));
				this.runs.push(...next.items.filter(run => !known.has(run.id)));
				this.hasMore = next.has_more;
				this.loaded = true;
			} finally {
				if (epoch === sessionEpoch()) this.loading = false;
			}
		},
		/** Loads the newest runs again, because a change to an image also changes its tile here. */
		async refresh(poll = false) {
			if (this.loading) return;
			const epoch = sessionEpoch();
			this.loading = true;
			try {
				const asked = new Set(this.runs.map(run => run.id));
				const size = poll ? IMAGE_RUNS_PAGE_SIZE : Math.min(100, Math.max(IMAGE_RUNS_PAGE_SIZE, asked.size));
				const newest = await imageRuns(undefined, size);
				if (epoch !== sessionEpoch()) return;
				Object.assign(this, withNewestRuns({runs: this.runs, hasMore: this.hasMore}, asked, newest, poll), {loaded: true});
			} finally {
				if (epoch === sessionEpoch()) this.loading = false;
			}
		},
		async start(request: ImageRunRequest): Promise<ImageRun> {
			const run = await startImageRun(request);
			if (!request.source_id) this.runs.unshift(run);
			return run;
		},
		async refreshRunning() {
			if (this.loading) return;
			const epoch = sessionEpoch();
			const running = new Set(this.runs.filter(run => run.status === 'running').map(run => run.id));
			await this.refresh(true);
			if (epoch !== sessionEpoch()) return;
			await Promise.all(
				this.runs
					.slice(IMAGE_RUNS_PAGE_SIZE)
					.filter(run => run.status === 'running')
					.map(run => this.refreshOlder(run.id))
			);
			if (epoch !== sessionEpoch()) return;
			for (const run of this.runs) if (run.status === 'running') running.delete(run.id);
			if (running.size) this.spent();
		},
		/** Loads a run again that is not among the newest ones; one that was deleted elsewhere goes. */
		async refreshOlder(id: string) {
			try {
				const run = await imageRun(id);
				this.runs = this.runs.map(known => (known.id === id ? run : known));
			} catch (error) {
				if ((error as {status?: number}).status === 404) this.runs = this.runs.filter(run => run.id !== id);
			}
		},
		/** Loads the user's budget again after a run, which may have used it up. */
		spent() {
			inflight('my-budget', () => useBudgetStore().fetchMyBudget()).catch(() => {});
		},
		async remove(id: string) {
			await deleteImageRun(id);
			this.runs = this.runs.filter(run => run.id !== id);
			if (this.hasMore) await this.refresh().catch(() => {});
		},
		/** The model for an action that sends `references` pictures: the given one if it can, else an image model, else the user's default or a favourite chat model. */
		modelFor(action: ImageAction, output: ImageOutput, preferred?: string, references = 0): ImageModel | undefined {
			const budget = useBudgetStore();
			const able = this.modelsFor(action, output, references).filter(model => !budget.isModelBlocked(model));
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
