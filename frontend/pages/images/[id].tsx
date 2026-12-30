import {View, Text, Scroll} from 'nsh';
import {unref, each, Dynamic} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {WideScroll, HtmlImg, HtmlForm, HtmlButton} from '../../ui/html';
import {ShadButton, ShadDropdownMenu, ShadDropdownMenuTrigger, ShadDropdownMenuContent, ShadDropdownMenuItem, ShadSkeleton, ShadInput} from '../../ui';
import {NuxtLink} from '../../lib/nuxt';
import {onKeyStroke, useMediaQuery, useObjectUrl} from '../../lib/vueuse';
import {AlertTriangle, ArrowLeft, BoxSelect, Download, Layers, Loader2, Maximize2, PenTool, Scissors, Sparkles} from '../../lib/icons';
import {toast} from '../../lib/toast';
import ImageCanvas from '../../components/images/ImageCanvas';
import ImageCreating from '../../components/images/ImageCreating';
import ImageLayersPanel from '../../components/images/ImageLayersPanel';
import ImageModelSelect from '../../components/images/ImageModelSelect';
import ImageSvgPanel from '../../components/images/ImageSvgPanel';
import type {ImageAction, ImageArea, ImageModel, ImageOutput, ImageRunRequest, ImageVersion} from '../../../legacy/types/images';
import {postFile} from '../../composables/api/files';
import {pictureFile, saveAs, toPng} from '../../lib/image-export';
import {hasSvgEdits, noSvgEdits, readSvg, svgUrl} from '../../../legacy/utils/svgEdit';
import {useMainStore} from '../../stores';
import {useImageStore} from '../../stores/imageStore';
import {useRoute, useRouter, navigateTo} from '../../lib/nuxt';
import {computed, ref, watch} from '../../lib/vue';
import {useImageVersions} from '../../composables/useImageVersions';
import {formatMoney, formatDateTime} from '../../utils/format';
import {imageErrorMessage, saveSvgVersion} from '../../composables/api/images';
import {imageFormat} from '../../../legacy/utils/imageRuns';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {key: 'image', titleKey: 'images.title', titleFallback: 'Images'};

export default function PagesImagesId(props: ComponentProps) {
	/** One page for all versions: switching between them must not load everything again. */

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

	const imageId = computed(() => String(route.params.id));
	const edits = ref(noSvgEdits());
	const {versions, failed, index, current, waiting, load, follow, open} = useImageVersions(imageId, allowed, () => hasSvgEdits(edits.value));

	const starting = ref(false);
	const prompt = ref('');
	const modelId = ref<string>();
	const selecting = ref(false);
	const area = ref<ImageArea | null>(null);
	const hiddenLayers = ref<string[]>([]);
	const markup = ref('');
	const preview = ref('');

	const madeWith = computed(() => versions.value[index.value]?.run.model?.id);

	const previewUrl = useObjectUrl(computed(() => (preview.value ? new Blob([preview.value], {type: 'image/svg+xml'}) : null)));
	const pictureUrls = computed(() => {
		if (!current.value) return [];
		if (current.value.layers.length) return current.value.layers.filter(layer => !hiddenLayers.value.includes(layer.id)).map(layer => layer.url);
		return [current.value.kind === 'svg' && previewUrl.value ? previewUrl.value : current.value.url];
	});
	/** While a chat model draws, the canvas shows its unfinished drawing, which is never downloaded or sent. */
	const shownUrls = computed(() => (waiting.value?.preview ? [svgUrl(waiting.value.preview)] : pictureUrls.value));

	/** The model for an action on this version. Every action sends the picture itself as a reference, except that a chat model reads the code of an SVG. */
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

	watch(imageId, () => {
		area.value = null;
		selecting.value = false;
		hiddenLayers.value = [];
		modelId.value = undefined;
	});

	/** Polling replaces `current` every time, so only another version counts as a change: this throws the user's edits away. */
	watch(
		() => current.value?.id,
		async () => {
			const result = current.value;
			markup.value = preview.value = '';
			edits.value = noSvgEdits();
			if (result?.kind !== 'svg') return;
			try {
				const text = await (await fetch(result.url)).text();
				readSvg(text);
				if (current.value?.id === result.id) markup.value = text;
			} catch {
				toast.error(store.getTranslation('images.open_failed'));
			}
		}
	);

	/** An SVG as a reference for a model that reads pictures only: a PNG of it with the user's edits. */
	async function svgReferences(modelId: string, action: ImageAction): Promise<string[]> {
		const {width, height, kind} = current.value!;
		const {image} = images.models.find(model => model.id === modelId)!;
		if (kind !== 'svg' || (image.writes_code && (action === 'change' || !image.max_references))) return [];
		const scale = Math.max(1024 / Math.max(width, height), 256 / Math.min(width, height));
		const png = await toPng(pictureUrls.value, Math.round(width * scale), Math.round(height * scale), '#ffffff');
		return [(await postFile(new File([png], 'image.png', {type: 'image/png'}), 'image')).id];
	}

	/** Runs one of the page's requests, with its buttons disabled and `failure` shown when it is refused. */
	async function attempt(request: () => Promise<void>, failure: string) {
		starting.value = true;
		try {
			await request();
		} catch (error) {
			toast.error(imageErrorMessage(error, failure));
		} finally {
			starting.value = false;
		}
	}

	const start = (request: Omit<ImageRunRequest, 'source_id'>) =>
		attempt(async () => {
			follow(await images.start({...request, source_id: imageId.value, reference_ids: await svgReferences(request.model_id, request.action)}));
			prompt.value = '';
			selecting.value = false;
			area.value = null;
		}, 'images.start_failed');

	const run = (action: ImageAction, model: ImageModel, output: ImageOutput) => start({format: {}, action, model_id: model.id, prompt: '', output});

	function change() {
		const model = selecting.value ? areaModel.value : changeModel.value;
		if (!prompt.value.trim() || !model || !current.value) return;
		start({
			format: {},
			action: selecting.value ? 'area' : 'change',
			model_id: model.id,
			prompt: prompt.value.trim(),
			output: current.value.kind,
			area: area.value ?? undefined,
		});
	}

	const more = () =>
		attempt(async () => {
			const {run} = versions.value[index.value]!;
			const {id, image} = moreModel.value!;
			await images.start({
				action: 'generate',
				model_id: id,
				prompt: run.prompt || versions.value[0]!.run.prompt,
				output: current.value!.kind,
				format: imageFormat(image, run.format),
				count: 4,
				reference_ids: current.value!.kind === 'svg' ? await svgReferences(id, 'generate') : [imageId.value],
			});
			router.push('/images');
		}, 'images.start_failed');

	const save = (svg: string) => attempt(async () => open(await saveSvgVersion(imageId.value, svg)), 'images.save_failed');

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
			const file = await (kind === 'svg' ? toPng : pictureFile)(pictureUrls.value, Math.round(width * scale), Math.round(height * scale));
			const url = URL.createObjectURL(file);
			saveAs(url, `${filename.value}.${/^image\/(jpeg|webp)/.exec(file.type)?.[1] ?? 'png'}`);
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		} catch {
			toast.error(store.getTranslation('images.download_failed'));
		}
	}

	const narrow = useMediaQuery('(width < 40rem)');
	const areaButton = () => (
		<ShadButton
			type='button'
			variant={selecting.value ? 'secondary' : 'ghost'}
			size='sm'
			testID='image-select-area'
			onClick={toggleArea}
			accessibilityState={{pressed: selecting.value}}
		>
			<BoxSelect />
			<Text class='shrink min-w-auto'>{store.getTranslation(selecting.value ? 'images.select_area_cancel' : 'images.select_area')}</Text>
		</ShadButton>
	);

	return (
		<Scroll keyboardShouldPersistTaps='handled' class='shrink min-w-auto h-full' contentClass='flex flex-col lg:h-full'>
			<View class='flex shrink-0 items-center gap-2 border-b border-border px-3 py-2' web={{element: 'header'}}>
				<ShadButton asChild variant='ghost' size='sm'>
					<NuxtLink to='/images' testID='image-back'>
						<ArrowLeft />
						<Text>{store.getTranslation('images.title')}</Text>
					</NuxtLink>
				</ShadButton>
				<Text class='min-w-0 flex-1 truncate text-sm text-muted-foreground' role='header' accessibilityLevel={1}>
					{unref(versions)[0]?.run.prompt}
				</Text>
				<If when={unref(current) && moreModel.value}>
					<ShadButton class='max-sm:hidden' variant='ghost' size='sm' disabled={starting.value} testID='image-more' onClick={more}>
						<Sparkles />
						<Text class='shrink min-w-auto'>{store.getTranslation('images.more_like_this')}</Text>
					</ShadButton>
				</If>
				<If when={unref(current)}>
					<ShadDropdownMenu>
						<ShadDropdownMenuTrigger asChild>
							<ShadButton size='sm' testID='image-download'>
								<Download />
								<Text class='shrink min-w-auto'>{store.getTranslation('images.download')}</Text>
							</ShadButton>
						</ShadDropdownMenuTrigger>
						<ShadDropdownMenuContent align='end'>
							<If when={unref(current).kind === 'svg'}>
								<ShadDropdownMenuItem onClick={downloadSvg}>
									<Text class='shrink min-w-auto'>{store.getTranslation('images.download_svg')}</Text>
								</ShadDropdownMenuItem>
							</If>
							<ShadDropdownMenuItem testID='image-download-png' onClick={downloadPng}>
								<Text class='shrink min-w-auto'>{store.getTranslation('images.download_png')}</Text>
							</ShadDropdownMenuItem>
						</ShadDropdownMenuContent>
					</ShadDropdownMenu>
				</If>
			</View>
			<If
				when={unref(failed)}
				else={
					<If
						when={!unref(current)}
						else={
							<View class='shrink flex flex-col lg:min-h-0 lg:flex-1 lg:flex-row'>
								<View class='shrink flex min-w-0 flex-col lg:min-h-0 lg:flex-1'>
									<ImageCanvas
										class={cx('max-lg:h-[55dvh] max-lg:flex-none')}
										area={area.value}
										onUpdateArea={($value: any) => {
											area.value = $value;
										}}
										result={unref(current)}
										urls={shownUrls.value}
										alt={unref(versions)[unref(index)]!.run.prompt}
										selecting={selecting.value}
										transparent={
											unref(current).kind === 'svg' ||
											unref(current).layers.length > 0 ||
											unref(versions)[unref(index)]!.run.action === 'transparent'
										}
									>
										<If when={unref(waiting)}>
											<View
												class={cx(
													'absolute inset-0 flex',
													unref(waiting).preview ? 'items-end p-2' : 'items-center justify-center bg-background/60'
												)}
											>
												<ImageCreating run={unref(waiting)} />
											</View>
										</If>
									</ImageCanvas>
									<If when={unref(versions)[unref(index)]?.run.error}>
										<View
											class='flex shrink-0 items-center gap-2 px-4 py-2 text-sm text-muted-foreground'
											role='status'
											testID='image-notice'
											web={{element: 'p'}}
										>
											<AlertTriangle class='h-4 w-4 shrink-0' />
											<Text class='shrink min-w-auto'>{unref(versions)[unref(index)]!.run.error}</Text>
										</View>
									</If>
									<WideScroll
										class='shrink-0 border-t border-border'
										contentClass='flex items-center gap-2 px-4 py-3'
										accessibilityLabel={store.getTranslation('images.versions')}
										web={{element: 'ol'}}
									>
										<Each of={each(unref(versions))} key={(version, position) => version.run.id}>
											{(version, position) => (
												<View class='min-w-auto block shrink-0' web={{element: 'li'}}>
													<If
														when={version().result}
														else={
															<View
																class='flex h-14 items-center gap-2 rounded-lg bg-muted px-3 text-xs'
																role={version().run.status === 'failed' ? 'alert' : 'status'}
																testID='image-version-pending'
															>
																<If
																	when={version().run.status === 'failed'}
																	else={<Loader2 class='h-4 w-4 animate-spin motion-reduce:animate-none' />}
																>
																	<AlertTriangle class='h-4 w-4 text-destructive' />
																</If>
																<Text class='shrink min-w-auto'>
																	{version().run.status === 'failed'
																		? (version().run.error ?? store.getTranslation('images.failed'))
																		: versionLabel(version(), position())}
																</Text>
															</View>
														}
													>
														<NuxtLink
															class={cx(
																'border-border block h-14 w-14 overflow-hidden rounded-lg border-2 bg-artwork bg-clip-padding outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60',
																position() === unref(index) ? 'border-primary' : 'border-transparent opacity-70 hover:opacity-100'
															)}
															to={`/images/${version().result.id}`}
															replace
															aria-current={position() === unref(index) ? 'true' : undefined}
															accessibilityLabel={versionLabel(version(), position())}
															accessibilityHint={versionLabel(version(), position())}
															testID='image-version'
														>
															<HtmlImg class='h-full w-full object-cover' src={version().result.url} alt='' />
														</NuxtLink>
													</If>
												</View>
											)}
										</Each>
									</WideScroll>
									<If when={changeModel.value}>
										<HtmlForm class='shrink-0 px-4 pb-4' onSubmit={change}>
											<View class='flex items-center gap-1 rounded-2xl border border-border bg-card p-2 max-sm:flex-wrap focus-within:border-ring/60'>
												<If when={areaModel.value && !narrow.value}>{areaButton()}</If>
												<ShadInput
													class='h-8 min-w-0 flex-1 max-sm:basis-full border-none bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent'
													modelValue={prompt.value}
													onUpdateModelValue={($value: any) => {
														prompt.value = $value;
													}}
													maxlength='10000'
													testID='image-change'
													accessibilityLabel={store.getTranslation('images.change')}
													placeholder={store.getTranslation(
														!selecting.value ? 'images.change_placeholder' : area.value ? 'images.change_area' : 'images.draw_area'
													)}
												/>
												<If when={areaModel.value && narrow.value}>{areaButton()}</If>
												<ImageModelSelect
													selected={selecting.value ? areaModel.value : changeModel.value}
													action={selecting.value ? 'area' : 'change'}
													output={unref(current).kind}
													references={1}
													onSelect={($event: any) => {
														modelId.value = $event;
													}}
												/>
												<ShadButton
													class='max-sm:ml-auto'
													type='submit'
													size='sm'
													disabled={!prompt.value.trim() || starting.value || (selecting.value && !area.value)}
													testID='image-change-submit'
												>
													<If when={starting.value}>
														<Loader2 class='animate-spin' />
													</If>
													<Text class='shrink min-w-auto'>{store.getTranslation('images.change')}</Text>
												</ShadButton>
											</View>
										</HtmlForm>
									</If>
								</View>
								<View
									class='flex shrink-0 flex-col lg:min-h-0 border-border bg-card max-lg:border-t lg:w-80 lg:border-l'
									accessibilityLabel={store.getTranslation('images.tools')}
									web={{element: 'aside'}}
								>
									<If
										when={unref(current).kind === 'svg' && markup.value}
										else={
											<If when={unref(current).layers.length}>
												<ImageLayersPanel
													hidden={hiddenLayers.value}
													onUpdateHidden={($value: any) => {
														hiddenLayers.value = $value;
													}}
													layers={unref(current).layers}
												/>
											</If>
										}
									>
										<ImageSvgPanel
											edits={edits.value}
											onUpdateEdits={($value: any) => {
												edits.value = $value;
											}}
											markup={markup.value}
											saving={starting.value}
											onPreview={($event: any) => {
												preview.value = $event;
											}}
											onSave={save}
										/>
									</If>
									<If when={offers.value.length}>
										<View
											class={cx('block shrink-0 p-4', {'border-t border-border': unref(current).kind === 'svg' || unref(current).layers.length})}
											web={{element: 'section'}}
										>
											<Text class='mb-1 text-sm font-medium' role='header' accessibilityLevel={2}>
												{store.getTranslation('images.actions.title')}
											</Text>
											<View class='block -mx-2' web={{element: 'ul'}}>
												<Each of={each(offers.value)} key={offer => offer.action}>
													{offer => (
														<View class='block' web={{element: 'li'}}>
															<HtmlButton
																class='flex w-full items-center gap-3 rounded-md px-2 py-2 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/60 disabled:opacity-50'
																type='button'
																disabled={starting.value || unref(waiting)?.action === offer().action}
																testID={`image-action-${offer().action}`}
																onClick={() => {
																	run(offer().action, offer().model, offer().output);
																}}
															>
																<If
																	when={unref(waiting)?.action === offer().action}
																	else={<Dynamic class='h-4 w-4 shrink-0 text-muted-foreground' is={offer().icon} />}
																>
																	<Loader2 class='h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none' />
																</If>
																<View class='block min-w-0 flex-1'>
																	<Text class='block text-sm'>{store.getTranslation(`images.actions.${offer().action}`)}</Text>
																	<Text class='block truncate text-xs text-muted-foreground'>
																		{store.getTranslation('images.actions.with', {model: offer().model.display_name})}
																	</Text>
																</View>
																<If when={offer().model.image.usual_costs[offer().action]}>
																	<Text class='shrink min-w-auto text-xs tabular-nums text-muted-foreground'>
																		{store.getTranslation('images.about', {
																			cost: formatMoney(offer().model.image.usual_costs[offer().action]!),
																		})}
																	</Text>
																</If>
															</HtmlButton>
														</View>
													)}
												</Each>
											</View>
										</View>
									</If>
									<If when={unref(current).kind !== 'svg'}>
										<View class='mt-auto grid shrink-0 grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 border-t border-border p-4 text-xs'>
											<Each of={each(facts.value)} key={entry => entry[0]}>
												{entry => (
													<>
														<Text class='shrink text-muted-foreground'>{store.getTranslation(`images.facts.${entry()[0]}`)}</Text>
														<Text class='shrink text-right tabular-nums'>{entry()[1]}</Text>
													</>
												)}
											</Each>
										</View>
									</If>
								</View>
							</View>
						}
					>
						<ShadSkeleton class='m-8 flex-1 rounded-xl' />
					</If>
				}
			>
				<View class='flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center' role='alert'>
					<Text class='shrink text-sm text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('images.open_failed')}
					</Text>
					<ShadButton variant='outline' onClick={unref(load)}>
						<Text class='shrink min-w-auto'>{store.getTranslation('common.refresh')}</Text>
					</ShadButton>
				</View>
			</If>
		</Scroll>
	);
}
