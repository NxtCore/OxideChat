import {cx} from '../../lib/utils';
import {window, navigator} from '../../lib/browser';
import {View, Text} from 'nsh';
import {unref, each} from '../../lib/vue';
import {HtmlForm} from '../../ui/html';
import SettingsPage from '../../components/settings/SettingsPage';
import SettingsListSkeleton from '../../components/settings/ListSkeleton';
import SettingsConfigFileBadge from '../../components/settings/ConfigFileBadge';
import {
	ShadButton,
	ShadLabel,
	ShadInput,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadDialogFooter,
} from '../../ui';
import {Copy, Loader2} from '../../lib/icons';
import {onMounted, ref} from '../../lib/vue';
import {useMainStore} from '../../stores';
import type {ScimProviderSummary} from '../../../legacy/types/generated/ScimProviderSummary';
import type {ScimTokenResponse} from '../../../legacy/types/generated/ScimTokenResponse';
import {useRuntimeConfig} from '../../lib/nuxt';
import {createScimToken, revokeScimToken, scimTokens} from '../../composables/api/scim';
import {errorMessage} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.scim', titleFallback: 'SCIM'};

export default function PagesSettingsScim(props: ComponentProps) {
	const store = useMainStore();
	const t = (key: string, params?: Record<string, string>) => store.getTranslation(`settings.scim.${key}`, params);

	const baseUrl = new URL('/api/v1/scim/v2', useRuntimeConfig().public.baseURL || window.location.origin).toString();
	const tokens = ref<ScimTokenResponse[]>([]);
	const providers = ref<ScimProviderSummary[]>([]);
	const loading = ref(true);
	const name = ref('');
	const providerId = ref('');
	const creating = ref(false);
	const secret = ref('');
	const revoking = ref<ScimTokenResponse | null>(null);

	async function copy(value: string) {
		await navigator.clipboard.writeText(value);
		store.toast(store.getTranslation('common.copied'), {type: 'success'});
	}

	async function create() {
		creating.value = true;
		try {
			const created = await createScimToken({name: name.value.trim(), provider_id: providerId.value});
			tokens.value = [created.token, ...tokens.value];
			secret.value = created.secret;
			name.value = '';
		} catch (e: any) {
			store.toast(t('create_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			creating.value = false;
		}
	}

	async function revoke() {
		const token = revoking.value;
		if (!token) return;
		revoking.value = null;
		try {
			await revokeScimToken(token.id);
			tokens.value = tokens.value.filter(item => item.id !== token.id);
			store.toast(t('revoked'), {type: 'success'});
		} catch (e: any) {
			store.toast(t('revoke_error'), {type: 'error', description: errorMessage(e, '')});
		}
	}

	onMounted(async () => {
		try {
			const response = await scimTokens();
			tokens.value = response.tokens.filter(token => !token.revoked_at);
			providers.value = response.providers;
			providerId.value = response.providers[0]?.id ?? '';
		} catch (e: any) {
			store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			loading.value = false;
		}
	});

	return (
		<SettingsPage title={t('title')} description={t('description')}>
			<If
				when={loading.value}
				else={
					<View class='block space-y-6'>
						<View class='block space-y-2 rounded-lg border border-border bg-card p-4'>
							<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
								{t('base_url')}
							</Text>
							<View class='flex items-center gap-2'>
								<Text class={cx('font-mono min-w-0 flex-1 break-all rounded-md bg-muted/40 px-3 py-2 text-sm')} testID='scim-base-url'>
									{unref(baseUrl)}
								</Text>
								<ShadButton
									variant='outline'
									size='sm'
									accessibilityLabel={t('copy_base_url')}
									accessibilityHint={t('copy_base_url')}
									onClick={() => {
										copy(unref(baseUrl));
									}}
								>
									<Copy class='h-4 w-4' />
								</ShadButton>
							</View>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{t('base_url_hint')}
							</Text>
							<Text class='text-xs text-muted-foreground' testID='scim-groups-hint' web={{element: 'p'}}>
								{t('groups_hint')}
							</Text>
						</View>
						<If when={secret.value}>
							<View class='block space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-4'>
								<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
									{t('secret_title')}
								</Text>
								<View class='flex items-start gap-2'>
									<Text class={cx('font-mono min-w-0 flex-1 break-all text-sm')} testID='scim-token-secret'>
										{secret.value}
									</Text>
									<ShadButton
										variant='outline'
										size='sm'
										accessibilityLabel={t('copy_secret')}
										accessibilityHint={t('copy_secret')}
										onClick={() => {
											copy(secret.value);
										}}
									>
										<Copy class='h-4 w-4' />
									</ShadButton>
								</View>
								<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
									{t('secret_hint')}
								</Text>
							</View>
						</If>
						<If
							when={providers.value.length === 0}
							else={
								<HtmlForm class='flex flex-wrap items-end gap-3 rounded-lg border border-border bg-card p-4' onSubmit={create}>
									<View class='block min-w-48 flex-1 space-y-1'>
										<ShadLabel for='scim-token-name'>
											<Text class='shrink min-w-auto'>{t('name')}</Text>
										</ShadLabel>
										<ShadInput
											id='scim-token-name'
											modelValue={name.value}
											onUpdateModelValue={($value: any) => {
												name.value = $value;
											}}
											maxlength='100'
											testID='scim-token-name'
										/>
									</View>
									<View class='shrink min-w-auto block space-y-1'>
										<ShadLabel>
											<Text class='shrink min-w-auto'>{t('provider')}</Text>
										</ShadLabel>
										<ShadSelect
											modelValue={providerId.value}
											onUpdateModelValue={($value: any) => {
												providerId.value = $value;
											}}
										>
											<ShadSelectTrigger class='w-56' testID='scim-token-provider'>
												<ShadSelectValue />
											</ShadSelectTrigger>
											<ShadSelectContent>
												<Each of={each(providers.value)} key={provider => provider.id}>
													{provider => (
														<ShadSelectItem value={provider().id}>
															<Text>{provider().name}</Text>
														</ShadSelectItem>
													)}
												</Each>
											</ShadSelectContent>
										</ShadSelect>
									</View>
									<ShadButton type='submit' disabled={creating.value || !name.value.trim() || !providerId.value} testID='scim-token-create'>
										<If when={creating.value}>
											<Loader2 class='h-4 w-4 animate-spin' />
										</If>
										<Text class='shrink min-w-auto'>{t('create')}</Text>
									</ShadButton>
								</HtmlForm>
							}
						>
							<Text class='rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground' testID='scim-no-providers' web={{element: 'p'}}>
								{t('no_providers')}
							</Text>
						</If>
						<If when={tokens.value.length === 0}>
							<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
								{t('empty')}
							</Text>
						</If>
						<Each of={each(tokens.value)} key={token => token.id}>
							{token => (
								<View class='flex items-center justify-between gap-4 rounded-lg border border-border bg-card p-4' testID='scim-token-row'>
									<View class='shrink block min-w-0'>
										<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
											{token().name}{' '}
											<Text class='font-mono text-xs text-muted-foreground'>
												{'…'}
												{token().last_four}
											</Text>
										</Text>
										<Text class='mt-0.5 text-xs text-muted-foreground' web={{element: 'p'}}>
											{token().provider.name}
											{' · '}
											{t('created')}
											{': '}
											{store.formatDate(token().created_at, 'L LT')}
											{' · '}
											{t('last_used')}
											{': '}
											{token().last_used_at ? store.formatDate(token().last_used_at, 'L LT') : t('never')}
										</Text>
									</View>
									<If
										when={token().managed_by_config_file}
										else={
											<ShadButton
												variant='outline'
												size='sm'
												testID='scim-token-revoke'
												onClick={() => {
													revoking.value = token();
												}}
											>
												<Text class='shrink min-w-auto'>{t('revoke')}</Text>
											</ShadButton>
										}
									>
										<SettingsConfigFileBadge />
									</If>
								</View>
							)}
						</Each>
					</View>
				}
			>
				<SettingsListSkeleton icon={false} rows={2} />
			</If>
			<ShadDialog open={revoking.value !== null} onUpdateOpen={value => !value && (revoking.value = null)}>
				<ShadDialogContent class='sm:max-w-[420px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{t('revoke')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{t('revoke_confirm', {name: revoking.value?.name ?? ''})}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								revoking.value = null;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton variant='destructive' testID='scim-token-revoke-confirm' onClick={revoke}>
							<Text class='shrink min-w-auto'>{t('revoke')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</SettingsPage>
	);
}
