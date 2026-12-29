import {View, Text} from 'nsh';
import {expose, each, onKeys} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {HtmlForm, HtmlImg, HtmlButton, HtmlInput} from '../../ui/html';
import {ShadTextarea, ShadTabs, ShadTabsList, ShadTabsTrigger, ShadSelect, ShadSelectTrigger, ShadSelectContent, ShadSelectItem, ShadButton} from '../../ui';
import {ImagePlus, Loader2, X} from '../../lib/icons';
import {toast} from '../../lib/toast';
import {fileErrorMessage, fileUrl, postFile} from '../../composables/api/files';
import {IMAGE_UPLOAD_TYPES} from '../../composables/useImageUpload';
import type {ImageOutput, ImageRun} from '../../../legacy/types/images';
import ImageModelSelect from './ImageModelSelect';
import RatioShape from './RatioShape';
import {useMainStore} from '../../stores';
import {useImageStore} from '../../stores/imageStore';
import {ref, computed, watch, nextTick} from '../../lib/vue';
import {imageFormat} from '../../../legacy/utils/imageRuns';
import {imageErrorMessage} from '../../composables/api/images';
import {formatMoney} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export default function ImagesImageComposer(props: ComponentProps) {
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
		if (!event.clipboardData?.getData('text')) event.preventDefault();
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
				format: imageFormat(model.value!.image, {aspect_ratio: ratio.value, resolution: resolution.value, quality: quality.value}),
				count: Number(count.value),
				reference_ids: references.value.map(reference => reference.id),
			});
		} catch (error) {
			toast.error(imageErrorMessage(error, 'images.start_failed'));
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
			if (!model.value) return;
			const format = imageFormat(model.value.image, run.format);
			ratio.value = format.aspect_ratio ?? ratios.value[0] ?? '';
			resolution.value = format.resolution ?? resolutions.value[0] ?? '';
			quality.value = format.quality ?? 'auto';
			promptField.value?.$el.focus();
		});
	}

	expose(props, {reuse});

	return (
		<HtmlForm
			class={cx(
				'border-border shrink min-w-auto rounded-2xl border bg-card transition-colors',
				dragging.value ? 'border-primary' : 'border-border focus-within:border-ring/60'
			)}
			testID='image-composer'
			onSubmit={submit}
			onDragover={() => {
				dragging.value = canReference.value;
			}}
			onDragleave={() => {
				dragging.value = false;
			}}
			onDrop={drop}
		>
			<If when={references.value.length}>
				<View class='flex flex-wrap gap-2 px-4 pt-4'>
					<Each of={each(references.value)} key={(reference, index) => reference.id}>
						{(reference, index) => (
							<View class='shrink block relative h-16 w-16 overflow-hidden rounded-lg border border-border'>
								<HtmlImg class='h-full w-full object-cover' src={reference().url} alt={store.getTranslation('images.reference', {number: index() + 1})} />
								<HtmlButton
									class='absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-background/90 outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring'
									type='button'
									accessibilityLabel={store.getTranslation('images.remove_reference', {number: index() + 1})}
									onClick={() => {
										references.value.splice(index(), 1);
									}}
								>
									<X class='h-3 w-3' />
								</HtmlButton>
							</View>
						)}
					</Each>
				</View>
			</If>
			<ShadTextarea
				class={cx(
					'max-h-60 min-h-20 resize-none border-none bg-transparent px-4 pt-4 text-base shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent'
				)}
				ref={(el: any) => {
					promptField.value = dom(el);
				}}
				modelValue={prompt.value}
				onUpdateModelValue={($value: any) => {
					prompt.value = $value;
				}}
				rows='2'
				maxlength='10000'
				testID='image-prompt'
				accessibilityLabel={store.getTranslation('images.prompt')}
				placeholder={store.getTranslation(output.value === 'svg' ? 'images.prompt_svg' : 'images.prompt_image')}
				onKeydown={onKeys('enter.exact.prevent', submit)}
				onPaste={paste}
			/>
			<View class='flex flex-wrap items-center gap-1 p-2'>
				<If when={outputs.value.length > 1}>
					<ShadTabs
						class='mr-1'
						modelValue={output.value}
						onUpdateModelValue={($value: any) => {
							output.value = $value;
						}}
					>
						<ShadTabsList class='h-8' accessibilityLabel={store.getTranslation('images.output')}>
							<ShadTabsTrigger class='px-3' value='image'>
								<Text class='shrink min-w-auto'>{store.getTranslation('images.output_image')}</Text>
							</ShadTabsTrigger>
							<ShadTabsTrigger class='px-3' value='svg' testID='image-output-svg'>
								<Text class='shrink min-w-auto'>{store.getTranslation('images.output_svg')}</Text>
							</ShadTabsTrigger>
						</ShadTabsList>
					</ShadTabs>
				</If>
				<ImageModelSelect
					selected={model.value}
					action='generate'
					output={output.value}
					onSelect={($event: any) => {
						modelId.value = $event;
					}}
				/>
				<If when={ratios.value.length}>
					<ShadSelect
						modelValue={ratio.value}
						onUpdateModelValue={($value: any) => {
							ratio.value = $value;
						}}
					>
						<ShadSelectTrigger class={cx(plainTrigger)} size='sm' accessibilityLabel={store.getTranslation('images.aspect_ratio')} testID='image-ratio'>
							<RatioShape ratio={ratio.value} />
							<Text class='shrink min-w-auto'>{ratio.value}</Text>
						</ShadSelectTrigger>
						<ShadSelectContent>
							<Each of={each(ratios.value)} key={option => option}>
								{option => (
									<ShadSelectItem value={option()}>
										<RatioShape ratio={option()} />
										<Text>{option()}</Text>
									</ShadSelectItem>
								)}
							</Each>
						</ShadSelectContent>
					</ShadSelect>
				</If>
				<If when={resolutions.value.length}>
					<ShadSelect
						modelValue={resolution.value}
						onUpdateModelValue={($value: any) => {
							resolution.value = $value;
						}}
					>
						<ShadSelectTrigger class={cx(plainTrigger)} size='sm' accessibilityLabel={store.getTranslation('images.resolution')}>
							<Text class='shrink min-w-auto'>{resolution.value}</Text>
						</ShadSelectTrigger>
						<ShadSelectContent>
							<Each of={each(resolutions.value)} key={option => option}>
								{option => (
									<ShadSelectItem value={option()}>
										<Text>{option()}</Text>
									</ShadSelectItem>
								)}
							</Each>
						</ShadSelectContent>
					</ShadSelect>
				</If>
				<If when={qualities.value.length}>
					<ShadSelect
						modelValue={quality.value}
						onUpdateModelValue={($value: any) => {
							quality.value = $value;
						}}
					>
						<ShadSelectTrigger class={cx(plainTrigger)} size='sm' accessibilityLabel={store.getTranslation('images.quality.label')} testID='image-quality'>
							<Text class='shrink min-w-auto'>{qualityLabel(quality.value)}</Text>
						</ShadSelectTrigger>
						<ShadSelectContent>
							<Each of={each(['auto', ...qualities.value])} key={option => option}>
								{option => (
									<ShadSelectItem value={option()}>
										<Text>{qualityLabel(option())}</Text>
									</ShadSelectItem>
								)}
							</Each>
						</ShadSelectContent>
					</ShadSelect>
				</If>
				<ShadSelect
					modelValue={count.value}
					onUpdateModelValue={($value: any) => {
						count.value = $value;
					}}
				>
					<ShadSelectTrigger class={cx(plainTrigger)} size='sm' accessibilityLabel={store.getTranslation('images.count')}>
						<Text class='shrink min-w-auto'>{countLabel(count.value)}</Text>
					</ShadSelectTrigger>
					<ShadSelectContent>
						<Each of={each(['1', '2', '3', '4'])} key={option => option}>
							{option => (
								<ShadSelectItem value={option()}>
									<Text>{countLabel(option())}</Text>
								</ShadSelectItem>
							)}
						</Each>
					</ShadSelectContent>
				</ShadSelect>
				<If when={canReference.value}>
					<ShadButton
						type='button'
						variant='ghost'
						size='sm'
						disabled={uploading.value}
						onClick={() => {
							fileInput.value?.click();
						}}
					>
						<If when={uploading.value} else={<ImagePlus />}>
							<Loader2 class='animate-spin' />
						</If>
						<Text class='shrink min-w-auto'>{store.getTranslation('images.add_reference')}</Text>
					</ShadButton>
				</If>
				<HtmlInput
					class='shrink min-w-auto hidden'
					ref={(el: any) => {
						fileInput.value = dom(el);
					}}
					type='file'
					multiple
					accept={IMAGE_UPLOAD_TYPES.join(',')}
					onChange={pick}
				/>
				<View class='shrink min-w-auto ml-auto flex items-center gap-3 pl-2'>
					<If when={model.value?.image.usual_costs.generate}>
						<Text class='shrink min-w-auto text-xs tabular-nums text-muted-foreground' testID='image-usual-cost'>
							{store.getTranslation('images.usual_cost', {cost: formatMoney(model.value.image.usual_costs.generate * Number(count.value))})}
						</Text>
					</If>
					<ShadButton type='submit' disabled={!canSubmit.value} testID='image-generate'>
						<If when={starting.value}>
							<Loader2 class='animate-spin' />
						</If>
						<Text class='shrink min-w-auto'>{store.getTranslation('images.generate')}</Text>
					</ShadButton>
				</View>
			</View>
		</HtmlForm>
	);
}
