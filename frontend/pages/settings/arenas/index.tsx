import {View, Text} from 'nsh';
import {attributes} from '../../../lib/page-parts';
import {each} from '../../../lib/vue';
import {HtmlImg} from '../../../ui/html';
import ConfigFileBadge from '../../../components/settings/ConfigFileBadge';
import SettingsPage from '../../../components/settings/SettingsPage';
import SettingsListSkeleton from '../../../components/settings/ListSkeleton';
import {ShadButton, ShadSwitch} from '../../../ui';
import {NuxtLink} from '../../../lib/nuxt';
import {Plus, Swords} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {usePresetStore} from '../../../stores/presetStore';
import type {PresetResponse} from '../../../../legacy/types/presets';
import {useRouter} from '../../../lib/nuxt';
import {computed, onMounted} from '../../../lib/vue';
import {isArena, presetToRequest, presetScopeLabel} from '../../../../legacy/utils/presets';
import {errorMessage} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.arenas', titleFallback: 'Arenas'};

export default function PagesSettingsArenasIndex(props: ComponentProps) {
	const store = useMainStore();
	const presetStore = usePresetStore();
	const router = useRouter();

	const t = (key: string) => store.getTranslation(`presets.arena.settings.${key}`);

	const arenas = computed(() => presetStore.presets.filter(isArena));
	const canCreate = computed(() => !!presetStore.scopes && (presetStore.scopes.installation || presetStore.scopes.teams.length > 0));

	onMounted(() => Promise.all([presetStore.ensurePresets(), presetStore.ensureScopes()]));

	async function setEnabled(arena: PresetResponse, enabled: boolean) {
		try {
			await presetStore.updatePreset(arena.id, {...presetToRequest(arena), is_enabled: enabled});
			store.toast(store.getTranslation(enabled ? 'presets.settings.enabled_toast' : 'presets.settings.disabled_toast'), {type: 'success'});
		} catch (e: any) {
			store.toast(store.getTranslation('presets.settings.save_error'), {type: 'error', description: errorMessage(e, '')});
		}
	}

	return (
		<SettingsPage
			title={t('title')}
			description={t('description')}
			actionsSlot={
				canCreate.value
					? () => (
							<ShadButton
								testID='arena-create'
								onClick={() => {
									router.push('/settings/arenas/new');
								}}
							>
								<Plus class='h-4 w-4' />
								<Text class='shrink min-w-auto'>{t('create')}</Text>
							</ShadButton>
						)
					: undefined
			}
		>
			<If
				when={!presetStore.loaded}
				else={
					<If
						when={arenas.value.length === 0}
						else={
							<View class='block space-y-2'>
								<Each of={each(arenas.value)} key={arena => arena.id}>
									{arena => (
										<View
											class='flex items-center gap-4 rounded-lg border border-border bg-card px-4 py-3'
											testID='arena-row'
											{...attributes({'data-preset-key': arena().key})}
										>
											<View class='flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-primary/10'>
												<If when={arena().icon} else={<Swords class='h-5 w-5 text-primary' />}>
													<HtmlImg class='shrink h-full w-full object-cover' src={arena().icon} alt='' />
												</If>
											</View>
											<NuxtLink class='min-w-0 flex-1' to={`/settings/arenas/${arena().id}`}>
												<View class='flex flex-wrap items-center gap-2'>
													<Text class='shrink min-w-auto font-medium text-foreground'>{arena().name}</Text>
													<Text class='shrink min-w-auto rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary'>
														{presetScopeLabel(arena(), store.getTranslation)}
													</Text>
													<If when={arena().managed_by_config_file}>
														<ConfigFileBadge />
													</If>
													<If when={arena().unavailable}>
														<Text class='shrink min-w-auto rounded-full bg-destructive/10 px-2 py-0.5 text-xs text-destructive'>
															{store.getTranslation(`presets.unavailable.${arena().unavailable}`)}
														</Text>
													</If>
												</View>
												<Text class='truncate text-sm text-muted-foreground' web={{element: 'p'}}>
													{store.getTranslation('presets.arena.picker_subtitle', {count: String(arena().levels.length)})}
												</Text>
											</NuxtLink>
											<If when={arena().can_edit}>
												<ShadSwitch
													testID='arena-row-enabled'
													modelValue={arena().is_enabled}
													disabled={arena().disabled_by_admin && !presetStore.scopes?.installation}
													accessibilityLabel={store.getTranslation('presets.settings.enabled')}
													onUpdateModelValue={value => setEnabled(arena(), Boolean(value))}
												/>
											</If>
										</View>
									)}
								</Each>
							</View>
						}
					>
						<View class='flex flex-col items-center rounded-xl border border-dashed border-border px-6 py-12 text-center' testID='arenas-empty'>
							<Swords class='mb-4 h-10 w-10 text-primary' />
							<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
								{t('empty_title')}
							</Text>
							<Text class='shrink mt-1 max-w-md text-sm text-muted-foreground' web={{element: 'p'}}>
								{t('empty_description')}
							</Text>
						</View>
					</If>
				}
			>
				<SettingsListSkeleton />
			</If>
		</SettingsPage>
	);
}
