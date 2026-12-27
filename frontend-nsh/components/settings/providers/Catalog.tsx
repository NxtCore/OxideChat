import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import SettingsProvidersSection from './Section';
import {ShadInput} from '../../../ui';
import {Loader2} from '../../../lib/icons';
import {refDebounced} from '../../../lib/vueuse';
import {useMainStore} from '../../../stores';
import {ref, watch} from '../../../lib/vue';
import {providerCatalog} from '../../../composables/api/providers';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsProvidersCatalog(props: {providerId: string} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`settings.providers.${key}`);
	const search = ref('');
	const query = refDebounced(search, 500);
	const models = ref<any[]>([]);
	const loading = ref(false);

	watch(
		query,
		async value => {
			loading.value = true;
			try {
				models.value = (await providerCatalog(props.providerId, {page: '1', size: '50', query: value}))?.items ?? [];
			} catch (e) {
				console.error('Failed to load catalog:', e);
			} finally {
				loading.value = false;
			}
		},
		{immediate: true}
	);

	return (
		<SettingsProvidersSection title={t('tab_catalog')}>
			<ShadInput
				modelValue={search.value}
				onUpdateModelValue={($value: any) => {
					search.value = $value;
				}}
				type='text'
				placeholder={t('catalog_search')}
				accessibilityLabel={t('catalog_search')}
			/>
			<If
				when={loading.value}
				else={
					<If
						when={models.value.length === 0}
						else={
							<View class='block -mx-5 -mb-5 border-t border-border'>
								<Each of={each(models.value)} key={model => model.id}>
									{model => (
										<View
											class={cx(
												'border-b border-border last:border-b-0 flex items-center justify-between gap-3 px-5 py-2.5',
												model().availability_state === 'USER_UNAVAILABLE' ? 'opacity-60' : ''
											)}
										>
											<View class='shrink block min-w-0'>
												<Text class='truncate text-sm font-medium' web={{element: 'p'}}>
													{model().display_name}
												</Text>
												<Text class='truncate font-mono text-xs text-muted-foreground' web={{element: 'p'}}>
													{model().gateway_model_id}
												</Text>
											</View>
											<If
												when={model().availability_state === 'USER_UNAVAILABLE'}
												else={
													<Text class='min-w-auto shrink-0 rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success'>
														{t('catalog_available')}
													</Text>
												}
											>
												<Text class='min-w-auto shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground'>
													{t('catalog_disabled_key')}
												</Text>
											</If>
										</View>
									)}
								</Each>
							</View>
						}
					>
						<Text class='py-8 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
							{t('catalog_empty')}
						</Text>
					</If>
				}
			>
				<View class='flex items-center justify-center py-8 text-muted-foreground'>
					<Loader2 class='h-5 w-5 animate-spin' />
				</View>
			</If>
		</SettingsProvidersSection>
	);
}
