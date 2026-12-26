<template>
	<form
		class="rounded-2xl border bg-card transition-colors"
		:class="dragging ? 'border-primary' : 'border-border focus-within:border-ring/60'"
		data-testid="image-composer"
		@submit.prevent="submit"
		@dragover.prevent="dragging = canReference"
		@dragleave="dragging = false"
		@drop.prevent="drop"
	>
		<div v-if="references.length" class="flex flex-wrap gap-2 px-4 pt-4">
			<div v-for="(reference, index) in references" :key="reference.id" class="relative h-16 w-16 overflow-hidden rounded-lg border border-border">
				<img :src="reference.url" :alt="store.getTranslation('images.reference', {number: index + 1})" class="h-full w-full object-cover" />
				<button
					type="button"
					class="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-background/90 outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring"
					:aria-label="store.getTranslation('images.remove_reference', {number: index + 1})"
					@click="references.splice(index, 1)"
				>
					<X class="h-3 w-3" />
				</button>
			</div>
		</div>

		<ShadTextarea
			ref="promptField"
			v-model="prompt"
			rows="2"
			maxlength="10000"
			class="max-h-60 min-h-20 resize-none border-none bg-transparent px-4 pt-4 text-base shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent"
			data-testid="image-prompt"
			:aria-label="store.getTranslation('images.prompt')"
			:placeholder="store.getTranslation(output === 'svg' ? 'images.prompt_svg' : 'images.prompt_image')"
			@keydown.enter.exact.prevent="submit"
			@paste="paste"
		/>

		<div class="flex flex-wrap items-center gap-1 p-2">
			<ShadTabs v-if="outputs.length > 1" v-model="output" class="mr-1">
				<ShadTabsList class="h-8" :aria-label="store.getTranslation('images.output')">
					<ShadTabsTrigger value="image" class="px-3">{{ store.getTranslation('images.output_image') }}</ShadTabsTrigger>
					<ShadTabsTrigger value="svg" class="px-3" data-testid="image-output-svg">{{ store.getTranslation('images.output_svg') }}</ShadTabsTrigger>
				</ShadTabsList>
			</ShadTabs>
			<ImageModelSelect :selected="model" action="generate" :output="output" @select="modelId = $event" />
			<ShadSelect v-if="ratios.length" v-model="ratio">
				<ShadSelectTrigger size="sm" :class="plainTrigger" :aria-label="store.getTranslation('images.aspect_ratio')" data-testid="image-ratio"
					><RatioShape :ratio="ratio" />{{ ratio }}</ShadSelectTrigger
				>
				<ShadSelectContent>
					<ShadSelectItem v-for="option in ratios" :key="option" :value="option"><RatioShape :ratio="option" />{{ option }}</ShadSelectItem>
				</ShadSelectContent>
			</ShadSelect>
			<ShadSelect v-if="resolutions.length" v-model="resolution">
				<ShadSelectTrigger size="sm" :class="plainTrigger" :aria-label="store.getTranslation('images.resolution')">{{ resolution }}</ShadSelectTrigger>
				<ShadSelectContent>
					<ShadSelectItem v-for="option in resolutions" :key="option" :value="option">{{ option }}</ShadSelectItem>
				</ShadSelectContent>
			</ShadSelect>
			<ShadSelect v-if="qualities.length" v-model="quality">
				<ShadSelectTrigger size="sm" :class="plainTrigger" :aria-label="store.getTranslation('images.quality.label')" data-testid="image-quality">{{
					qualityLabel(quality)
				}}</ShadSelectTrigger>
				<ShadSelectContent>
					<ShadSelectItem v-for="option in ['auto', ...qualities]" :key="option" :value="option">{{ qualityLabel(option) }}</ShadSelectItem>
				</ShadSelectContent>
			</ShadSelect>
			<ShadSelect v-model="count">
				<ShadSelectTrigger size="sm" :class="plainTrigger" :aria-label="store.getTranslation('images.count')">{{ countLabel(count) }}</ShadSelectTrigger>
				<ShadSelectContent>
					<ShadSelectItem v-for="option in ['1', '2', '3', '4']" :key="option" :value="option">{{ countLabel(option) }}</ShadSelectItem>
				</ShadSelectContent>
			</ShadSelect>
			<ShadButton v-if="canReference" type="button" variant="ghost" size="sm" :disabled="uploading" @click="fileInput?.click()">
				<Loader2 v-if="uploading" class="animate-spin" /><ImagePlus v-else />{{ store.getTranslation('images.add_reference') }}
			</ShadButton>
			<input ref="fileInput" type="file" class="hidden" multiple :accept="IMAGE_UPLOAD_TYPES.join(',')" @change="pick" />

			<div class="ml-auto flex items-center gap-3 pl-2">
				<span v-if="model?.image.usual_costs.generate" class="text-xs tabular-nums text-muted-foreground" data-testid="image-usual-cost">{{
					store.getTranslation('images.usual_cost', {cost: formatMoney(model.image.usual_costs.generate * Number(count))})
				}}</span>
				<ShadButton type="submit" :disabled="!canSubmit" data-testid="image-generate"
					><Loader2 v-if="starting" class="animate-spin" />{{ store.getTranslation('images.generate') }}</ShadButton
				>
			</div>
		</div>
	</form>
</template>

<script setup lang="ts">
import {ImagePlus, Loader2, X} from 'lucide-vue-next';
import {toast} from 'vue-sonner';
import {fileErrorMessage, fileUrl, postFile} from '~/composables/api/files';
import {IMAGE_UPLOAD_TYPES} from '~/composables/useImageUpload';
import type {ImageOutput, ImageRun} from '~/types/images';
import ImageModelSelect from './ImageModelSelect.vue';
import RatioShape from './RatioShape.vue';

const store = useMainStore();
const images = useImageStore();

const prompt = ref('');
const output = ref<ImageOutput>('image');
const modelId = ref<string>();
const ratio = ref('1:1');
const resolution = ref('');
const quality = ref('auto');
const count = ref('1');
const references = ref<{id: string; url: string}[]>([]);
const uploading = ref(false);
const starting = ref(false);
const dragging = ref(false);
const fileInput = ref<HTMLInputElement>();
const promptField = ref<{$el: HTMLTextAreaElement}>();

/** The qualities with a translation; a provider may list others. */
const QUALITIES = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];
const plainTrigger = 'border-transparent bg-transparent px-2 shadow-none hover:bg-accent dark:bg-transparent dark:hover:bg-accent/50';

/** What some model can make; both until the models are loaded. */
const outputs = computed(() => (['image', 'svg'] as const).filter(kind => !images.modelsLoaded || images.modelsFor('generate', kind).length));
const model = computed(() => images.modelFor('generate', output.value, modelId.value));
const ratios = computed(() => model.value?.image.aspect_ratios ?? []);
const resolutions = computed(() => model.value?.image.resolutions ?? []);
const qualities = computed(() => model.value?.image.qualities ?? []);
const canReference = computed(() => references.value.length < (model.value?.image.max_references ?? 0));
const canSubmit = computed(() => Boolean(prompt.value.trim() && model.value && !starting.value && !uploading.value));
const qualityLabel = (value: string) => (QUALITIES.includes(value) ? store.getTranslation(`images.quality.${value}`) : value);
const countLabel = (value: string) => store.getTranslation(value === '1' ? 'images.count_one' : 'images.count_many', {count: value});

watch(
	model,
	next => {
		if (!next) return;
		if (!ratios.value.includes(ratio.value)) ratio.value = ratios.value[0] ?? '';
		if (!resolutions.value.includes(resolution.value)) resolution.value = resolutions.value[0] ?? '';
		if (!qualities.value.includes(quality.value)) quality.value = 'auto';
		references.value = references.value.slice(0, next.image.max_references);
	},
	{immediate: true}
);

watch(
	[outputs, output],
	() => {
		if (outputs.value.length && !outputs.value.includes(output.value)) output.value = outputs.value[0]!;
	},
	{immediate: true}
);

async function addFiles(files: File[]) {
	const free = (model.value?.image.max_references ?? 0) - references.value.length;
	const pictures = files.filter(file => IMAGE_UPLOAD_TYPES.includes(file.type)).slice(0, free);
	uploading.value = true;
	try {
		for (const file of pictures) {
			const stored = await postFile(file, 'image');
			references.value.push({id: stored.id, url: stored.url ?? fileUrl(stored.id)});
		}
	} catch (error) {
		toast.error(fileErrorMessage(error));
	} finally {
		uploading.value = false;
	}
}

function pick(event: Event) {
	const input = event.target as HTMLInputElement;
	addFiles([...(input.files ?? [])]);
	input.value = '';
}

function drop(event: DragEvent) {
	dragging.value = false;
	addFiles([...(event.dataTransfer?.files ?? [])]);
}

function paste(event: ClipboardEvent) {
	const files = [...(event.clipboardData?.files ?? [])];
	if (!files.length) return;
	event.preventDefault();
	addFiles(files);
}

async function submit() {
	if (!canSubmit.value) return;
	starting.value = true;
	try {
		await images.start({
			action: 'generate',
			model_id: model.value!.id,
			prompt: prompt.value.trim(),
			output: output.value,
			aspect_ratio: ratio.value || undefined,
			resolution: resolution.value || undefined,
			quality: quality.value === 'auto' ? undefined : quality.value,
			count: Number(count.value),
			reference_ids: references.value.map(reference => reference.id),
		});
	} catch (error) {
		toast.error(errorMessage(error, store.getTranslation('images.start_failed')));
	} finally {
		starting.value = false;
	}
}

function reuse(run: ImageRun) {
	output.value = run.output;
	modelId.value = run.model?.id;
	prompt.value = run.prompt;
	count.value = String(run.count);
	nextTick(() => {
		if (run.aspect_ratio && ratios.value.includes(run.aspect_ratio)) ratio.value = run.aspect_ratio;
		if (run.resolution && resolutions.value.includes(run.resolution)) resolution.value = run.resolution;
		quality.value = run.quality && qualities.value.includes(run.quality) ? run.quality : 'auto';
		promptField.value?.$el.focus();
	});
}

defineExpose({reuse});
</script>
