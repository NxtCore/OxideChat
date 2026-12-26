<template>
	<div class="flex h-full flex-col max-lg:overflow-y-auto">
		<header class="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
			<ShadButton as-child variant="ghost" size="sm"
				><NuxtLink to="/images" data-testid="image-back"><ArrowLeft />{{ store.getTranslation('images.title') }}</NuxtLink></ShadButton
			>
			<h1 class="min-w-0 flex-1 truncate text-sm text-muted-foreground">{{ versions[0]?.run.prompt }}</h1>
			<ShadButton v-if="current && moreModel" variant="ghost" size="sm" class="max-sm:hidden" :disabled="starting" data-testid="image-more" @click="more"
				><Sparkles />{{ store.getTranslation('images.more_like_this') }}</ShadButton
			>
			<ShadDropdownMenu v-if="current">
				<ShadDropdownMenuTrigger as-child
					><ShadButton size="sm" data-testid="image-download"><Download />{{ store.getTranslation('images.download') }}</ShadButton></ShadDropdownMenuTrigger
				>
				<ShadDropdownMenuContent align="end">
					<ShadDropdownMenuItem v-if="current.kind === 'svg'" @click="downloadSvg">{{ store.getTranslation('images.download_svg') }}</ShadDropdownMenuItem>
					<ShadDropdownMenuItem data-testid="image-download-png" @click="downloadPng">{{ store.getTranslation('images.download_png') }}</ShadDropdownMenuItem>
				</ShadDropdownMenuContent>
			</ShadDropdownMenu>
		</header>

		<div v-if="failed" class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center" role="alert">
			<p class="text-sm text-muted-foreground">{{ store.getTranslation('images.open_failed') }}</p>
			<ShadButton variant="outline" @click="load">{{ store.getTranslation('common.refresh') }}</ShadButton>
		</div>
		<ShadSkeleton v-else-if="!current" class="m-8 flex-1 rounded-xl" />

		<div v-else class="flex flex-col lg:min-h-0 lg:flex-1 lg:flex-row">
			<div class="flex min-w-0 flex-col lg:min-h-0 lg:flex-1">
				<ImageCanvas
					v-model:area="area"
					class="max-lg:h-[55dvh] max-lg:flex-none"
					:result="current"
					:urls="shownUrls"
					:alt="versions[index]!.run.prompt"
					:selecting="selecting"
					:transparent="current.kind === 'svg' || current.layers.length > 0 || versions[index]!.run.action === 'transparent'"
				>
					<div v-if="waiting" class="absolute inset-0 flex" :class="waiting.preview ? 'items-end p-2' : 'items-center justify-center bg-background/60'">
						<ImageCreating :run="waiting" />
					</div>
				</ImageCanvas>

				<p v-if="versions[index]?.run.error" class="flex shrink-0 items-center gap-2 px-4 py-2 text-sm text-muted-foreground" role="status" data-testid="image-notice">
					<AlertTriangle class="h-4 w-4 shrink-0" />{{ versions[index]!.run.error }}
				</p>

				<ol class="flex shrink-0 items-center gap-2 overflow-x-auto border-t border-border px-4 py-3" :aria-label="store.getTranslation('images.versions')">
					<li v-for="(version, position) in versions" :key="version.run.id" class="shrink-0">
						<NuxtLink
							v-if="version.result"
							:to="`/images/${version.result.id}`"
							replace
							class="block h-14 w-14 overflow-hidden rounded-lg border-2 bg-white bg-clip-padding outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
							:class="position === index ? 'border-primary' : 'border-transparent opacity-70 hover:opacity-100'"
							:aria-current="position === index ? 'true' : undefined"
							:aria-label="versionLabel(version, position)"
							:title="versionLabel(version, position)"
							data-testid="image-version"
						>
							<img :src="version.result.url" alt="" class="h-full w-full object-cover" />
						</NuxtLink>
						<span
							v-else
							class="flex h-14 items-center gap-2 rounded-lg bg-muted px-3 text-xs"
							:role="version.run.status === 'failed' ? 'alert' : 'status'"
							data-testid="image-version-pending"
						>
							<AlertTriangle v-if="version.run.status === 'failed'" class="h-4 w-4 text-destructive" /><Loader2
								v-else
								class="h-4 w-4 animate-spin motion-reduce:animate-none"
							/>
							{{ version.run.status === 'failed' ? (version.run.error ?? store.getTranslation('images.failed')) : versionLabel(version, position) }}
						</span>
					</li>
				</ol>

				<form v-if="changeModel" class="shrink-0 px-4 pb-4" @submit.prevent="change">
					<div class="flex items-center gap-1 rounded-2xl border border-border bg-card p-2 max-sm:flex-wrap focus-within:border-ring/60">
						<ShadButton
							v-if="areaModel"
							type="button"
							:variant="selecting ? 'secondary' : 'ghost'"
							size="sm"
							:aria-pressed="selecting"
							data-testid="image-select-area"
							@click="toggleArea"
						>
							<BoxSelect />{{ store.getTranslation(selecting ? 'images.select_area_cancel' : 'images.select_area') }}
						</ShadButton>
						<ShadInput
							v-model="prompt"
							class="h-8 min-w-0 flex-1 max-sm:order-first max-sm:basis-full border-none bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
							maxlength="10000"
							data-testid="image-change"
							:aria-label="store.getTranslation('images.change')"
							:placeholder="store.getTranslation(!selecting ? 'images.change_placeholder' : area ? 'images.change_area' : 'images.draw_area')"
						/>
						<ImageModelSelect
							:selected="selecting ? areaModel : changeModel"
							:action="selecting ? 'area' : 'change'"
							:output="current.kind"
							:references="1"
							@select="modelId = $event"
						/>
						<ShadButton
							type="submit"
							size="sm"
							class="max-sm:ml-auto"
							:disabled="!prompt.trim() || starting || (selecting && !area)"
							data-testid="image-change-submit"
							><Loader2 v-if="starting" class="animate-spin" />{{ store.getTranslation('images.change') }}</ShadButton
						>
					</div>
				</form>
			</div>

			<aside class="flex shrink-0 flex-col lg:min-h-0 border-border bg-card max-lg:border-t lg:w-80 lg:border-l" :aria-label="store.getTranslation('images.tools')">
				<ImageSvgPanel v-if="current.kind === 'svg' && markup" :key="current.id" :markup="markup" :saving="starting" @preview="preview = $event" @save="save" />
				<ImageLayersPanel v-else-if="current.layers.length" v-model:hidden="hiddenLayers" :layers="current.layers" />

				<section v-if="offers.length" class="shrink-0 p-4" :class="{'border-t border-border': current.kind === 'svg' || current.layers.length}">
					<h2 class="mb-1 text-sm font-medium">{{ store.getTranslation('images.actions.title') }}</h2>
					<ul class="-mx-2">
						<li v-for="offer in offers" :key="offer.action">
							<button
								type="button"
								class="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/60 disabled:opacity-50"
								:disabled="starting || waiting?.action === offer.action"
								:data-testid="`image-action-${offer.action}`"
								@click="run(offer.action, offer.model, offer.output)"
							>
								<Loader2 v-if="waiting?.action === offer.action" class="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" />
								<component :is="offer.icon" v-else class="h-4 w-4 shrink-0 text-muted-foreground" />
								<span class="min-w-0 flex-1">
									<span class="block text-sm">{{ store.getTranslation(`images.actions.${offer.action}`) }}</span>
									<span class="block truncate text-xs text-muted-foreground">{{
										store.getTranslation('images.actions.with', {model: offer.model.display_name})
									}}</span>
								</span>
								<span v-if="offer.model.image.usual_costs[offer.action]" class="text-xs tabular-nums text-muted-foreground">{{
									store.getTranslation('images.about', {cost: formatMoney(offer.model.image.usual_costs[offer.action]!)})
								}}</span>
							</button>
						</li>
					</ul>
				</section>

				<dl v-if="current.kind !== 'svg'" class="mt-auto grid shrink-0 grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 border-t border-border p-4 text-xs">
					<template v-for="[label, value] in facts" :key="label">
						<dt class="text-muted-foreground">{{ store.getTranslation(`images.facts.${label}`) }}</dt>
						<dd class="text-right tabular-nums">{{ value }}</dd>
					</template>
				</dl>
			</aside>
		</div>
	</div>
</template>

<script setup lang="ts">
import {onKeyStroke, useIntervalFn, useObjectUrl} from '@vueuse/core';
import {AlertTriangle, ArrowLeft, BoxSelect, Download, Layers, Loader2, Maximize2, PenTool, Scissors, Sparkles} from 'lucide-vue-next';
import {toast} from 'vue-sonner';
import ImageCanvas from '~/components/images/ImageCanvas.vue';
import ImageCreating from '~/components/images/ImageCreating.vue';
import ImageLayersPanel from '~/components/images/ImageLayersPanel.vue';
import ImageModelSelect from '~/components/images/ImageModelSelect.vue';
import ImageSvgPanel from '~/components/images/ImageSvgPanel.vue';
import type {ImageAction, ImageArea, ImageModel, ImageOutput, ImageRunRequest, ImageVersion} from '~/types/images';
import {postFile} from '~/composables/api/files';
import {readSvg, saveAs, svgUrl, toPng} from '~/utils/svgEdit';

// One page for all versions: switching between them must not load everything again.
definePageMeta({key: 'image', titleKey: 'images.title', titleFallback: 'Images'});

const ACTIONS: {action: ImageAction; for: ImageOutput; makes: ImageOutput; icon: typeof Layers}[] = [
	{action: 'vectorize', for: 'image', makes: 'svg', icon: PenTool},
	{action: 'layers', for: 'image', makes: 'image', icon: Layers},
	{action: 'transparent', for: 'image', makes: 'image', icon: Scissors},
	{action: 'upscale', for: 'image', makes: 'image', icon: Maximize2},
];

const store = useMainStore();
const images = useImageStore();
const route = useRoute();
const router = useRouter();

const allowed = store.base?.images.available ?? false;
if (!allowed) navigateTo('/', {replace: true});

const versions = ref<ImageVersion[]>([]);
const failed = ref(false);
const starting = ref(false);
const prompt = ref('');
const modelId = ref<string>();
const selecting = ref(false);
const area = ref<ImageArea | null>(null);
const hiddenLayers = ref<string[]>([]);
const markup = ref('');
const preview = ref('');
const followed = ref<string | null>(null);

const imageId = computed(() => String(route.params.id));
const index = computed(() => versions.value.findIndex(version => version.result?.id === imageId.value));
const current = computed(() => versions.value[index.value]?.result ?? null);
const madeWith = computed(() => versions.value[index.value]?.run.model?.id);

/** The change the user waits for on the version they started it from; `preview` is what a chat model has drawn so far. */
const waiting = computed(() => versions.value.find(version => version.run.id === followed.value && version.run.status === 'running')?.run);

const previewUrl = useObjectUrl(computed(() => (preview.value ? new Blob([preview.value], {type: 'image/svg+xml'}) : null)));
const shownUrls = computed(() => {
	if (!current.value) return [];
	if (waiting.value?.preview) return [svgUrl(waiting.value.preview)];
	if (current.value.layers.length) return current.value.layers.filter(layer => !hiddenLayers.value.includes(layer.id)).map(layer => layer.url);
	return [current.value.kind === 'svg' && previewUrl.value ? previewUrl.value : current.value.url];
});

// Every action here sends the picture itself as a reference, except that a chat model reads the code of an SVG.
const forOutput = (action: ImageAction) => (current.value ? images.modelFor(action, current.value.kind, modelId.value ?? madeWith.value, 1) : undefined);
const changeModel = computed(() => forOutput('change'));
const areaModel = computed(() => (current.value?.kind === 'image' ? forOutput('area') : undefined));
const moreModel = computed(() => forOutput('generate'));
const offers = computed(() =>
	ACTIONS.filter(offer => offer.for === current.value?.kind && !(offer.action === 'layers' && current.value.layers.length)).flatMap(({action, makes, icon}) => {
		const model = images.modelFor(action, makes, madeWith.value, 1);
		return model ? [{action, output: makes, icon, model}] : [];
	})
);
const facts = computed(() => {
	const run = versions.value[index.value]!.run;
	return [
		['model', run.model?.display_name ?? null],
		['size', `${current.value!.width} × ${current.value!.height}`],
		['cost', run.cost === null ? null : formatMoney(run.cost)],
		['created', formatDateTime(run.created_at)],
	].filter((fact): fact is [string, string] => fact[1] !== null);
});

function versionLabel({run}: ImageVersion, position: number): string {
	if (position === 0) return store.getTranslation('images.original');
	if (run.action === 'change' || run.action === 'area') return run.prompt;
	return store.getTranslation(`images.actions.${run.action}`);
}

async function load() {
	if (!allowed) return;
	failed.value = false;
	try {
		[versions.value] = await Promise.all([imageVersions(imageId.value), images.ensureModels()]);
		failed.value = !current.value;
	} catch {
		failed.value = true;
	}
}

watch(
	imageId,
	id => {
		followed.value = null;
		area.value = null;
		selecting.value = false;
		hiddenLayers.value = [];
		modelId.value = undefined;
		if (!versions.value.some(version => version.result?.id === id)) load();
	},
	{immediate: true}
);

watch(current, async result => {
	markup.value = preview.value = '';
	if (result?.kind !== 'svg') return;
	try {
		const text = await (await fetch(result.url)).text();
		readSvg(text);
		if (current.value?.id === result.id) markup.value = text;
	} catch {
		toast.error(store.getTranslation('images.open_failed'));
	}
});

/** Shows a finished version by itself when the user is still on the one it was made from. */
async function refresh() {
	const before = versions.value;
	const pending = before.filter(version => version.run.status === 'running').map(version => version.run.id);
	const next = await imageVersions(imageId.value);
	versions.value = next;
	const finished = next.find(version => pending.includes(version.run.id) && version.result);
	if (finished && finished.run.id === followed.value) router.replace(`/images/${finished.result!.id}`);
}

/** An SVG as a reference for a model that reads pictures only: a PNG of what is shown. */
async function svgReferences(modelId: string, action: ImageAction): Promise<string[]> {
	const {width, height, kind} = current.value!;
	const {image} = images.models.find(model => model.id === modelId)!;
	if (kind !== 'svg' || (image.writes_code && (action === 'change' || !image.max_references))) return [];
	const scale = Math.max(1024 / Math.max(width, height), 256 / Math.min(width, height));
	const png = await toPng(shownUrls.value, Math.round(width * scale), Math.round(height * scale), '#ffffff');
	return [(await postFile(new File([png], 'image.png', {type: 'image/png'}), 'image')).id];
}

useIntervalFn(() => versions.value.some(version => version.run.status === 'running') && refresh().catch(() => {}), 2000);

async function start(request: Omit<ImageRunRequest, 'source_id'>) {
	starting.value = true;
	try {
		const run = await images.start({...request, source_id: imageId.value, reference_ids: await svgReferences(request.model_id, request.action)});
		versions.value.push({run, result: null});
		followed.value = run.id;
		prompt.value = '';
		selecting.value = false;
		area.value = null;
	} catch (error) {
		toast.error(errorMessage(error, store.getTranslation('images.start_failed')));
	} finally {
		starting.value = false;
	}
}

const run = (action: ImageAction, model: ImageModel, output: ImageOutput) => start({action, model_id: model.id, prompt: '', output});

function change() {
	const model = selecting.value ? areaModel.value : changeModel.value;
	if (!prompt.value.trim() || !model || !current.value) return;
	start({action: selecting.value ? 'area' : 'change', model_id: model.id, prompt: prompt.value.trim(), output: current.value.kind, area: area.value ?? undefined});
}

const offered = (options: string[], value: string | null) => options.find(option => option === value);

async function more() {
	const {run} = versions.value[index.value]!;
	starting.value = true;
	try {
		await images.start({
			action: 'generate',
			model_id: moreModel.value!.id,
			prompt: run.prompt || versions.value[0]!.run.prompt,
			output: current.value!.kind,
			aspect_ratio: offered(moreModel.value!.image.aspect_ratios, run.aspect_ratio),
			resolution: offered(moreModel.value!.image.resolutions, run.resolution),
			quality: offered(moreModel.value!.image.qualities, run.quality),
			count: 4,
			reference_ids: current.value!.kind === 'svg' ? await svgReferences(moreModel.value!.id, 'generate') : [imageId.value],
		});
		router.push('/images');
	} catch (error) {
		toast.error(errorMessage(error, store.getTranslation('images.start_failed')));
	} finally {
		starting.value = false;
	}
}

async function save(svg: string) {
	starting.value = true;
	try {
		const version = await saveSvgVersion(imageId.value, svg);
		versions.value.push(version);
		router.replace(`/images/${version.result!.id}`);
	} catch (error) {
		toast.error(errorMessage(error, store.getTranslation('images.save_failed')));
	} finally {
		starting.value = false;
	}
}

function toggleArea() {
	selecting.value = !selecting.value;
	area.value = null;
}

onKeyStroke('Escape', () => selecting.value && toggleArea());

const filename = computed(() =>
	(versions.value[0]?.run.prompt ?? 'image')
		.slice(0, 40)
		.replace(/[^\p{L}\p{N}]+/gu, '-')
		.replace(/^-|-$/g, '')
		.toLowerCase()
);

const downloadSvg = () => saveAs(previewUrl.value ?? current.value!.url, `${filename.value}.svg`);

async function downloadPng() {
	const {width, height, kind} = current.value!;
	const scale = kind === 'svg' ? Math.max(1, 2048 / Math.max(width, height)) : 1;
	try {
		const url = URL.createObjectURL(await toPng(shownUrls.value, Math.round(width * scale), Math.round(height * scale)));
		saveAs(url, `${filename.value}.png`);
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	} catch {
		toast.error(store.getTranslation('images.download_failed'));
	}
}
</script>
