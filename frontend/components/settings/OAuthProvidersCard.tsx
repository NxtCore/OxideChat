import {cx} from '../../lib/utils';
import {window} from '../../lib/browser';
import {View, Text} from 'nsh';
import {each} from '../../lib/vue';
import {DisabledArea, HtmlDetails, HtmlSummary} from '../../ui/html';
import ConfigFileBadge from './ConfigFileBadge';
import ConfigFileNotice from './ConfigFileNotice';
import SettingsRow from './Row';
import {
	ShadButton,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadLabel,
	ShadInput,
	ShadSwitch,
	ShadDialogFooter,
} from '../../ui';
import {computed, onMounted, reactive, ref} from '../../lib/vue';
import {useMainStore} from '../../stores';
import {ADMIN_CONFIG_EDIT} from '../../../legacy/types/generated/permissions';
import type {OAuthPresetResponse} from '../../../legacy/types/generated/OAuthPresetResponse';
import type {OAuthProviderResponse} from '../../../legacy/types/generated/OAuthProviderResponse';
import type {ClaimMapping} from '../../../legacy/types/generated/ClaimMapping';
import {oauthProviders, oauthPresets, updateOauthProvider, createOauthProvider, deleteOauthProvider} from '../../composables/api/app';
import {errorMessage} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

type EndpointField = 'authorization_url' | 'token_url' | 'userinfo_url';

type ClaimField = 'subject' | 'email' | 'email_verified' | 'name';

export default function SettingsOAuthProvidersCard(props: ComponentProps) {
	const endpointFields: EndpointField[] = ['authorization_url', 'token_url', 'userinfo_url'];
	const claimFields: ClaimField[] = ['subject', 'email', 'email_verified', 'name'];
	const DEFAULT_CLAIMS: ClaimMapping = {subject: 'sub', email: 'email', email_verified: 'email_verified', name: 'name', avatar: 'picture', groups: 'groups'};

	const store = useMainStore();
	const canEdit = computed(() => store.hasPermission(ADMIN_CONFIG_EDIT));

	const loaded = ref(false);
	const providers = ref<OAuthProviderResponse[]>([]);
	const presets = ref<OAuthPresetResponse[]>([]);
	const editing = ref<OAuthProviderResponse | null>(null);
	const dialogOpen = ref(false);
	const saving = ref(false);

	const form = reactive({
		slug: '',
		name: '',
		icon: null as string | null,
		issuer_url: '',
		authorization_url: '',
		token_url: '',
		userinfo_url: '',
		client_id: '',
		client_secret: '',
		scopes: '',
		claims: {...DEFAULT_CLAIMS} as ClaimMapping,
		trust_email: false,
		allow_registration: true,
		enabled: true,
	});

	const managed = computed(() => editing.value?.managed_by_config_file ?? false);
	const hasEndpoints = computed(
		() => form.issuer_url.trim() !== '' || (form.authorization_url.trim() !== '' && form.token_url.trim() !== '' && form.userinfo_url.trim() !== '')
	);
	const canSave = computed(
		() =>
			form.name.trim() !== '' &&
			form.client_id.trim() !== '' &&
			hasEndpoints.value &&
			(editing.value !== null || (/^[a-z0-9][a-z0-9-]{0,49}$/.test(form.slug) && form.client_secret !== ''))
	);
	const callbackUrl = computed(() => {
		if (editing.value) return editing.value.callback_url;
		const base = window.location.origin;
		return form.slug ? `${base}/api/v1/auth/oauth/${form.slug}/callback` : null;
	});

	function fill(source: {name: string; slug: string; icon: string | null; endpoints: OAuthPresetResponse['endpoints']; scopes: string[]; claim_mapping: ClaimMapping}) {
		form.name = source.name;
		form.slug = source.slug;
		form.icon = source.icon;
		form.issuer_url = source.endpoints.issuer_url ?? '';
		form.authorization_url = source.endpoints.authorization_url ?? '';
		form.token_url = source.endpoints.token_url ?? '';
		form.userinfo_url = source.endpoints.userinfo_url ?? '';
		form.scopes = source.scopes.join(' ');
		form.claims = {...source.claim_mapping};
	}

	function applyPreset(preset: OAuthPresetResponse | null) {
		const keep = {client_id: form.client_id, client_secret: form.client_secret};
		fill(
			preset ?? {
				name: '',
				slug: '',
				icon: null,
				endpoints: {issuer_url: null, authorization_url: null, token_url: null, userinfo_url: null},
				scopes: ['openid', 'email', 'profile'],
				claim_mapping: DEFAULT_CLAIMS,
			}
		);
		Object.assign(form, keep);
	}

	function openCreate() {
		editing.value = null;
		Object.assign(form, {client_id: '', client_secret: '', trust_email: false, allow_registration: true, enabled: true});
		applyPreset(null);
		dialogOpen.value = true;
	}

	function openEdit(item: OAuthProviderResponse) {
		editing.value = item;
		fill(item);
		Object.assign(form, {
			client_id: item.client_id,
			client_secret: '',
			trust_email: item.trust_email,
			allow_registration: item.allow_registration,
			enabled: item.enabled,
		});
		dialogOpen.value = true;
	}

	function orNull(value: string): string | null {
		return value.trim() === '' ? null : value.trim();
	}

	function requestBody() {
		return {
			slug: form.slug,
			name: form.name.trim(),
			icon: form.icon,
			endpoints: {
				issuer_url: orNull(form.issuer_url),
				authorization_url: orNull(form.authorization_url),
				token_url: orNull(form.token_url),
				userinfo_url: orNull(form.userinfo_url),
			},
			client_id: form.client_id.trim(),
			client_secret: form.client_secret || null,
			scopes: form.scopes.split(/[\s,]+/).filter(Boolean),
			claim_mapping: form.claims,
			trust_email: form.trust_email,
			allow_registration: form.allow_registration,
			enabled: form.enabled,
		};
	}

	async function load() {
		[providers.value, presets.value] = await Promise.all([oauthProviders<OAuthProviderResponse>(), oauthPresets<OAuthPresetResponse>()]);
		loaded.value = true;
	}

	async function run(action: () => Promise<unknown>) {
		saving.value = true;
		try {
			await action();
			await load();
			dialogOpen.value = false;
			store.toast(store.getTranslation('settings.admin_config.save_success'), {type: 'success'});
		} catch (e: any) {
			store.toast(store.getTranslation('settings.admin_config.save_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			saving.value = false;
		}
	}

	const save = () => run(() => (editing.value ? updateOauthProvider(editing.value.id, requestBody()) : createOauthProvider(requestBody())));
	const remove = () => run(() => deleteOauthProvider(editing.value!.id));

	onMounted(() => load().catch(() => {}));

	return (
		<If when={loaded.value}>
			<View class='shrink min-w-auto block mt-6 rounded-lg border border-border bg-card p-6' testID='oauth-card'>
				<View class='mb-4 flex items-start justify-between gap-4'>
					<View class='shrink min-w-auto block'>
						<Text class='text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
							{store.getTranslation('settings.admin_config.oauth.title')}
						</Text>
						<Text class='mt-0.5 text-xs text-muted-foreground' web={{element: 'p'}}>
							{store.getTranslation('settings.admin_config.oauth.description')}
						</Text>
					</View>
					<If when={canEdit.value}>
						<ShadButton size='sm' testID='oauth-add' onClick={openCreate}>
							<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_config.oauth.add')}</Text>
						</ShadButton>
					</If>
				</View>
				<If when={providers.value.length === 0}>
					<Text class='text-sm text-muted-foreground' testID='oauth-empty' web={{element: 'p'}}>
						{store.getTranslation('settings.admin_config.oauth.empty')}
					</Text>
				</If>
				<Each of={each(providers.value)} key={item => item.id}>
					{item => (
						<SettingsRow
							label={item().name}
							hint={item().enabled ? item().slug : `${item().slug} · ${store.getTranslation('settings.admin_config.oauth.disabled')}`}
						>
							<If when={item().managed_by_config_file}>
								<ConfigFileBadge />
							</If>
							<ShadButton
								variant='outline'
								size='sm'
								disabled={!canEdit.value}
								testID={`oauth-configure-${item().slug}`}
								onClick={() => {
									openEdit(item());
								}}
							>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_config.oauth.configure')}</Text>
							</ShadButton>
						</SettingsRow>
					)}
				</Each>
				<ShadDialog
					open={dialogOpen.value}
					onUpdateOpen={($value: any) => {
						dialogOpen.value = $value;
					}}
				>
					<ShadDialogContent class='max-h-[90vh] overflow-y-auto sm:max-w-[560px]'>
						<ShadDialogHeader>
							<ShadDialogTitle>
								<Text>{editing.value ? editing.value.name : store.getTranslation('settings.admin_config.oauth.add')}</Text>
							</ShadDialogTitle>
							<ShadDialogDescription>
								<Text>{store.getTranslation('settings.admin_config.oauth.description')}</Text>
							</ShadDialogDescription>
						</ShadDialogHeader>
						<If when={managed.value}>
							<ConfigFileNotice hint='sign_in' testID='oauth-config-file' />
						</If>
						<DisabledArea disabled={managed.value}>
							<View class='block space-y-4 py-2'>
								<If when={!editing.value}>
									<View class='block space-y-2'>
										<ShadLabel>
											<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_config.oauth.start_from')}</Text>
										</ShadLabel>
										<View class='flex flex-wrap gap-2'>
											<ShadButton
												variant='outline'
												size='sm'
												type='button'
												testID='oauth-preset-custom'
												onClick={() => {
													applyPreset(null);
												}}
											>
												<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_config.oauth.custom')}</Text>
											</ShadButton>
											<Each of={each(presets.value)} key={preset => preset.slug}>
												{preset => (
													<ShadButton
														variant='outline'
														size='sm'
														type='button'
														testID={`oauth-preset-${preset().slug}`}
														onClick={() => {
															applyPreset(preset());
														}}
													>
														<Text class='shrink min-w-auto'>{preset().name}</Text>
													</ShadButton>
												)}
											</Each>
										</View>
									</View>
								</If>
								<View class='grid gap-4 sm:grid-cols-2'>
									<View class='shrink block space-y-2'>
										<ShadLabel for='oauth-name'>
											<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_config.oauth.name')}</Text>
										</ShadLabel>
										<ShadInput
											id='oauth-name'
											modelValue={form.name}
											onUpdateModelValue={($value: any) => {
												form.name = $value;
											}}
											testID='oauth-name'
											autocomplete='off'
										/>
									</View>
									<View class='shrink block space-y-2'>
										<ShadLabel for='oauth-slug'>
											<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_config.oauth.slug')}</Text>
										</ShadLabel>
										<ShadInput
											id='oauth-slug'
											modelValue={form.slug}
											onUpdateModelValue={($value: any) => {
												form.slug = $value;
											}}
											disabled={Boolean(editing.value)}
											testID='oauth-slug'
											autocomplete='off'
										/>
									</View>
								</View>
								<If when={!editing.value}>
									<Text class='-mt-2 text-xs text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.admin_config.oauth.slug_hint')}
									</Text>
								</If>
								<View class='block space-y-2'>
									<ShadLabel for='oauth-issuer'>
										<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_config.oauth.issuer_url')}</Text>
									</ShadLabel>
									<ShadInput
										id='oauth-issuer'
										modelValue={form.issuer_url}
										onUpdateModelValue={($value: any) => {
											form.issuer_url = $value;
										}}
										testID='oauth-issuer'
										placeholder='https://id.example.com/realms/main'
										autocomplete='off'
									/>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.admin_config.oauth.issuer_hint')}
									</Text>
								</View>
								<View class='grid gap-4 sm:grid-cols-2'>
									<View class='shrink block space-y-2'>
										<ShadLabel for='oauth-client-id'>
											<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_config.oauth.client_id')}</Text>
										</ShadLabel>
										<ShadInput
											id='oauth-client-id'
											modelValue={form.client_id}
											onUpdateModelValue={($value: any) => {
												form.client_id = $value;
											}}
											testID='oauth-client-id'
											autocomplete='off'
										/>
									</View>
									<View class='shrink block space-y-2'>
										<ShadLabel for='oauth-client-secret'>
											<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_config.oauth.client_secret')}</Text>
										</ShadLabel>
										<ShadInput
											id='oauth-client-secret'
											modelValue={form.client_secret}
											onUpdateModelValue={($value: any) => {
												form.client_secret = $value;
											}}
											type='password'
											testID='oauth-client-secret'
											autocomplete='new-password'
											placeholder={editing.value ? '••••••••' : ''}
										/>
									</View>
								</View>
								<Text class='-mt-2 text-xs text-muted-foreground' web={{element: 'p'}}>
									{store.getTranslation('settings.admin_config.oauth.secret_hint')}
								</Text>
								<If when={callbackUrl.value}>
									<View class='block space-y-1'>
										<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('settings.admin_config.oauth.callback_hint')}
										</Text>
										<Text class={cx('font-mono block break-all rounded-md bg-muted p-2 text-xs')} testID='oauth-callback-url'>
											{callbackUrl.value}
										</Text>
									</View>
								</If>
								<View class='block space-y-2'>
									<ShadLabel for='oauth-scopes'>
										<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_config.oauth.scopes')}</Text>
									</ShadLabel>
									<ShadInput
										id='oauth-scopes'
										modelValue={form.scopes}
										onUpdateModelValue={($value: any) => {
											form.scopes = $value;
										}}
										testID='oauth-scopes'
										autocomplete='off'
									/>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.admin_config.oauth.scopes_hint')}
									</Text>
								</View>
								<HtmlDetails class='rounded-md border border-border p-3' testID='oauth-advanced'>
									<HtmlSummary class='cursor-pointer text-sm font-medium'>
										<Text>{store.getTranslation('settings.admin_config.oauth.advanced')}</Text>
									</HtmlSummary>
									<View class='block mt-3 space-y-3'>
										<Each of={each(endpointFields)} key={field => field}>
											{field => (
												<View class='block space-y-1'>
													<ShadLabel for={`oauth-${field()}`}>
														<Text class='shrink min-w-auto'>{store.getTranslation(`settings.admin_config.oauth.${field()}`)}</Text>
													</ShadLabel>
													<ShadInput
														id={`oauth-${field()}`}
														modelValue={form[field()]}
														onUpdateModelValue={($value: any) => {
															form[field()] = $value;
														}}
														testID={`oauth-${field()}`}
														autocomplete='off'
													/>
												</View>
											)}
										</Each>
										<Text class='pt-2 text-xs text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('settings.admin_config.oauth.claims_hint')}
										</Text>
										<View class='grid gap-3 sm:grid-cols-2'>
											<Each of={each(claimFields)} key={field => field}>
												{field => (
													<View class='shrink block space-y-1'>
														<ShadLabel for={`oauth-claim-${field()}`}>
															<Text class='shrink min-w-auto'>{store.getTranslation(`settings.admin_config.oauth.claim_${field()}`)}</Text>
														</ShadLabel>
														<ShadInput
															id={`oauth-claim-${field()}`}
															modelValue={form.claims[field()]}
															onUpdateModelValue={($value: any) => {
																form.claims[field()] = $value;
															}}
															testID={`oauth-claim-${field()}`}
															autocomplete='off'
														/>
													</View>
												)}
											</Each>
										</View>
									</View>
								</HtmlDetails>
								<SettingsRow label={store.getTranslation('settings.admin_config.oauth.enabled')}>
									<ShadSwitch
										modelValue={form.enabled}
										onUpdateModelValue={($value: any) => {
											form.enabled = $value;
										}}
										testID='oauth-enabled'
									/>
								</SettingsRow>
								<SettingsRow
									label={store.getTranslation('settings.admin_config.oauth.allow_registration')}
									hint={store.getTranslation('settings.admin_config.oauth.allow_registration_hint')}
								>
									<ShadSwitch
										modelValue={form.allow_registration}
										onUpdateModelValue={($value: any) => {
											form.allow_registration = $value;
										}}
										testID='oauth-allow-registration'
									/>
								</SettingsRow>
								<SettingsRow
									label={store.getTranslation('settings.admin_config.oauth.trust_email')}
									hint={store.getTranslation('settings.admin_config.oauth.trust_email_hint')}
								>
									<ShadSwitch
										modelValue={form.trust_email}
										onUpdateModelValue={($value: any) => {
											form.trust_email = $value;
										}}
										testID='oauth-trust-email'
									/>
								</SettingsRow>
							</View>
						</DisabledArea>
						<ShadDialogFooter class='gap-2 sm:gap-0'>
							<If when={editing.value && !managed.value}>
								<ShadButton class='mr-auto' variant='destructive' disabled={saving.value} testID='oauth-remove' onClick={remove}>
									<Text class='shrink min-w-auto'>{store.getTranslation('common.delete')}</Text>
								</ShadButton>
							</If>
							<View class='flex flex-row gap-2'>
								<ShadButton
									variant='outline'
									onClick={() => {
										dialogOpen.value = false;
									}}
								>
									<Text class='shrink min-w-auto'>{store.getTranslation(managed.value ? 'common.close' : 'common.cancel')}</Text>
								</ShadButton>
								<If when={!managed.value}>
									<ShadButton disabled={!canSave.value || saving.value} testID='oauth-save' onClick={save}>
										<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
									</ShadButton>
								</If>
							</View>
						</ShadDialogFooter>
					</ShadDialogContent>
				</ShadDialog>
			</View>
		</If>
	);
}
