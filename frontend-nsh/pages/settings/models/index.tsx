import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import {HtmlImg, Markup} from '../../../ui/html';
import SettingsPage from '../../../components/settings/SettingsPage';
import AppPagination from '../../../components/AppPagination';
import {ShadInput, ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem, ShadSkeleton} from '../../../ui';
import {NuxtLink} from '../../../lib/nuxt';
import {Bot, ChevronRight} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {useIconsStore} from '../../../stores/icons';
import {sanitizeSvg} from '../../../utils/sanitizeSvg';
import {useNuxtApp} from '../../../lib/nuxt';
import type {ModelListAdmin} from '../../../../frontend/types/chat';
import {MODEL_TYPES} from '../../../../frontend/types/generated/protocols';
import {ref, onMounted, watch, computed} from '../../../lib/vue';
import {adminModels} from '../../../composables/api/models';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.models', titleFallback: 'Models'};

export default function PagesSettingsModelsIndex(props: ComponentProps) {
	const store = useMainStore();
	const iconStore = useIconsStore();

	const hasMore = ref(false);
	const models = ref<ModelListAdmin[]>([]);
	const loading = ref(true);
	const search = ref('');
	const page = ref(1);
	const typeFilter = ref('all');
	const size = ref(20);
	let debounceTimer: ReturnType<typeof setTimeout>;

	onMounted(async () => {
		await loadModels();
	});

	const query = ref('');
	watch(search, newVal => {
		clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => {
			query.value = newVal;
			page.value = 1;
		}, 750);
	});

	watch(typeFilter, () => {
		if (page.value === 1) loadModels();
		else page.value = 1;
	});

	watch([query, page], () => loadModels());

	let modelsRequest = 0;
	async function loadModels() {
		const request = ++modelsRequest;
		loading.value = true;
		try {
			const res = await adminModels({
				page: page.value.toString(),
				size: size.value.toString(),
				query: query.value,
				...(typeFilter.value === 'all' ? {} : {kind: typeFilter.value}),
			});
			if (request !== modelsRequest) return;
			if (res) {
				hasMore.value = res.has_more;
				models.value = res.items;
			}
		} catch (e) {
			console.error(e);
			store.toast(store.getTranslation('settings.models.load_error'), {type: 'error'});
		} finally {
			if (request === modelsRequest) loading.value = false;
		}
	}

	const paginatedModels = computed(() => models.value);

	return (
		<SettingsPage title={store.getTranslation('settings.tabs.models')} description={store.getTranslation('settings.models.description')}>
			<View class='flex flex-row gap-2 mb-4'>
				<ShadInput
					class='flex-1'
					modelValue={search.value}
					onUpdateModelValue={($value: any) => {
						search.value = $value;
					}}
					type='text'
					accessibilityLabel={store.getTranslation('settings.models.search')}
					placeholder={store.getTranslation('settings.models.search')}
				/>
				<ShadSelect
					modelValue={typeFilter.value}
					onUpdateModelValue={($value: any) => {
						typeFilter.value = $value;
					}}
				>
					<ShadSelectTrigger class='w-44' testID='model-type-filter' accessibilityLabel={store.getTranslation('developer.models.type')}>
						<ShadSelectValue />
					</ShadSelectTrigger>
					<ShadSelectContent>
						<ShadSelectItem value='all'>
							<Text>{store.getTranslation('developer.models.all_types')}</Text>
						</ShadSelectItem>
						<Each of={each(MODEL_TYPES)} key={type => type}>
							{type => (
								<ShadSelectItem value={type()}>
									<Text>{store.getTranslation(`developer.model_type.${type()}`)}</Text>
								</ShadSelectItem>
							)}
						</Each>
					</ShadSelectContent>
				</ShadSelect>
			</View>
			<If
				when={loading.value}
				else={
					<If
						when={paginatedModels.value.length === 0}
						else={
							<View class='block space-y-2'>
								<Each of={each(paginatedModels.value)} key={model => model.id}>
									{model => (
										<NuxtLink
											class='block rounded-lg border border-border bg-card px-4 py-3 transition-all hover:border-primary/50 hover:bg-accent/10'
											to={`/settings/models/${model().id}`}
										>
											<View class='flex items-center gap-4'>
												<View class='shrink flex h-10 w-10 items-center justify-center rounded-md bg-muted overflow-hidden'>
													<If
														when={model().icon}
														else={
															<If
																when={iconStore.getProviderIcon(model().provider.name, model().model_id)?.type === 'svg'}
																else={
																	<If
																		when={iconStore.getProviderIcon(model().provider.name, model().model_id)?.type === 'png'}
																		else={<Bot class='h-6 w-6 text-muted-foreground' accessibilityElementsHidden />}
																	>
																		<HtmlImg
																			class='shrink h-5 w-5'
																			src={iconStore.getProviderIcon(model().provider.name, model().model_id)!.icon}
																			alt=''
																		/>
																	</If>
																}
															>
																<Markup
																	class='shrink h-5 w-5 flex items-center justify-center [&>svg]:h-full [&>svg]:w-full text-muted-foreground'
																	html={sanitizeSvg(iconStore.getProviderIcon(model().provider.name, model().model_id)?.icon ?? '')}
																	accessibilityElementsHidden
																/>
															</If>
														}
													>
														<HtmlImg class='shrink h-6 w-6 object-cover rounded' src={model().icon} alt='' />
													</If>
												</View>
												<View class='block flex-1 min-w-0'>
													<View class='flex flex-wrap items-center gap-x-2 gap-y-1'>
														<Text class='shrink min-w-auto font-medium text-foreground'>{model().display_name}</Text>
														<Text
															class='shrink min-w-auto rounded-md border border-border px-1.5 py-0.5 text-xs text-muted-foreground'
															testID={`model-type-${model().id}`}
														>
															{store.getTranslation(`developer.model_type.${model().type}`)}
														</Text>
														<If
															when={model().is_enabled}
															else={
																<View class='shrink min-w-auto inline-flex items-center rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive'>
																	<Text class='shrink min-w-auto'>{store.getTranslation('settings.models.disabled')}</Text>
																</View>
															}
														>
															<View class='shrink min-w-auto inline-flex items-center rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success'>
																<Text class='shrink min-w-auto'>{store.getTranslation('settings.models.active')}</Text>
															</View>
														</If>
													</View>
													<Text class='text-sm text-muted-foreground truncate'>
														{model().provider.name}
														{' • '}
														{model().model_id}
													</Text>
												</View>
												<ChevronRight class='h-5 w-5 text-muted-foreground' />
											</View>
										</NuxtLink>
									)}
								</Each>
							</View>
						}
					>
						<View class='flex items-center justify-center py-12 text-muted-foreground'>
							<View class='shrink min-w-auto block text-center'>
								<Text>
									<Bot class='h-12 w-12 mx-auto mb-4 opacity-50' />
								</Text>
								<Text web={{element: 'p'}}>{store.getTranslation('settings.models.no_models')}</Text>
							</View>
						</View>
					</If>
				}
			>
				<View class='block space-y-2'>
					<Each of={each(8)} key={i => i}>
						{i => (
							<View class='flex items-center gap-4 rounded-lg border border-border bg-card px-4 py-3'>
								<ShadSkeleton class='h-10 w-10 rounded-md' />
								<View class='min-w-auto block flex-1 space-y-2'>
									<ShadSkeleton class='h-4 w-48' />
									<ShadSkeleton class='h-3 w-72' />
								</View>
							</View>
						)}
					</Each>
				</View>
			</If>
			<AppPagination
				modelValue={page.value}
				onUpdateModelValue={($value: any) => {
					page.value = $value;
				}}
				hasMore={hasMore.value}
			/>
		</SettingsPage>
	);
}
