import {View, Text, Scroll} from 'nsh';
import {each} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {ShadButton, ShadSkeleton, ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadDialogFooter} from '../../ui';
import {useIntervalFn} from '../../lib/vueuse';
import {Loader2} from '../../lib/icons';
import {toast} from '../../lib/toast';
import ImageComposer from '../../components/images/ImageComposer';
import ImageRunRow from '../../components/images/ImageRunRow';
import {useChatStore} from '../../stores/chatStore';
import type {ImageRun} from '../../../frontend/types/images';
import {useMainStore} from '../../stores';
import {useImageStore} from '../../stores/imageStore';
import {ref, onMounted} from '../../lib/vue';
import {navigateTo} from '../../lib/nuxt';
import {errorMessage} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'images.title', titleFallback: 'Images'};

export default function PagesImagesIndex(props: ComponentProps) {
	const store = useMainStore();
	const images = useImageStore();
	const chatStore = useChatStore();

	const composer = ref<InstanceType<typeof ImageComposer>>();
	const removing = ref<ImageRun | null>(null);
	const failed = ref(false);

	const allowed = store.base?.images.available ?? false;
	if (!allowed) navigateTo('/', {replace: true});
	if (chatStore.activeChat) chatStore.setActiveChat(null);

	async function load(loadRuns: () => Promise<void>) {
		failed.value = false;
		try {
			await Promise.all([images.ensureModels(), loadRuns()]);
		} catch {
			failed.value = !images.loaded;
			if (images.loaded) toast.error(store.getTranslation('images.load_failed'));
		}
	}

	async function remove() {
		const run = removing.value!;
		removing.value = null;
		try {
			await images.remove(run.id);
		} catch (error) {
			toast.error(errorMessage(error, store.getTranslation('images.delete_failed')));
		}
	}

	useIntervalFn(() => images.running && images.refreshRunning().catch(() => {}), 2000);

	onMounted(() => allowed && load(images.loaded ? images.refresh : images.loadMore));

	return (
		<Scroll keyboardShouldPersistTaps='handled' class='shrink min-w-auto h-full' contentClass='block'>
			<View class='block mx-auto max-w-6xl px-4 py-6 lg:px-8'>
				<Text class='mb-4 text-xl font-semibold text-foreground' role='header' accessibilityLevel={1}>
					{store.getTranslation('images.title')}
				</Text>
				<ImageComposer
					ref={(el: any) => {
						composer.value = dom(el);
					}}
				/>
				<If when={images.modelsLoaded && !images.models.length}>
					<Text class='mt-3 text-sm text-muted-foreground' testID='image-no-models' web={{element: 'p'}}>
						{store.getTranslation('images.no_models')}
					</Text>
				</If>
				<If
					when={failed.value}
					else={
						<If
							when={!images.loaded}
							else={
								<If
									when={!images.runs.length}
									else={
										<View class='block mt-10 space-y-10'>
											<Each of={each(images.runs)} key={run => run.id}>
												{run => (
													<ImageRunRow
														run={run()}
														onReuse={() => {
															composer.value?.reuse(run());
														}}
														onRemove={() => {
															removing.value = run();
														}}
													/>
												)}
											</Each>
											<If when={images.hasMore}>
												<View class='flex justify-center'>
													<ShadButton
														variant='outline'
														disabled={images.loading}
														onClick={() => {
															load(images.loadMore);
														}}
													>
														<If when={images.loading}>
															<Loader2 class='animate-spin' />
														</If>
														<Text class='shrink min-w-auto'>{store.getTranslation('images.load_more')}</Text>
													</ShadButton>
												</View>
											</If>
										</View>
									}
								>
									<View class='block mt-10' testID='image-empty'>
										<Text class='text-base font-medium text-foreground' role='header' accessibilityLevel={2}>
											{store.getTranslation('images.empty_title')}
										</Text>
										<Text class='mt-1 max-w-[597px] text-sm text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('images.empty_text')}
										</Text>
									</View>
								</If>
							}
						>
							<View class='mt-10 grid grid-cols-2 gap-3 lg:grid-cols-4'>
								<Each of={each(4)} key={index => index}>
									{index => <ShadSkeleton class='aspect-square rounded-xl' />}
								</Each>
							</View>
						</If>
					}
				>
					<View class='mt-10 flex flex-col items-center gap-3 text-center' role='alert'>
						<Text class='shrink text-sm text-muted-foreground' web={{element: 'p'}}>
							{store.getTranslation('images.load_failed')}
						</Text>
						<ShadButton
							variant='outline'
							onClick={() => {
								load(images.loadMore);
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.refresh')}</Text>
						</ShadButton>
					</View>
				</If>
			</View>
			<ShadDialog
				open={removing.value !== null}
				onUpdateOpen={() => {
					removing.value = null;
				}}
			>
				<ShadDialogContent>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('images.delete_title')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{store.getTranslation('images.delete_text')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								removing.value = null;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton variant='destructive' onClick={remove}>
							<Text class='shrink min-w-auto'>{store.getTranslation('images.delete')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</Scroll>
	);
}
