import {View, Text} from 'nsh';
import {useEmit, each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlForm} from '../../../ui/html';
import SettingsUsersSection from './Section';
import {ShadLabel, ShadInput, ShadButton, ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadDialogFooter} from '../../../ui';
import {Copy, KeyRound, Loader2, MonitorSmartphone} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {SessionResponse} from '../../../../legacy/types/generated/SessionResponse';
import type {UserOverviewResponse} from '../../../../legacy/types/users';
import {computed, ref} from '../../../lib/vue';
import {updateAdminUser, revokeAdminUserSession} from '../../../composables/api/users';
import {errorMessage} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsUsersProfileTab(props: {overview: UserOverviewResponse; form: {email: string; username: string}} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const t = (key: string, args?: Record<string, string>) => store.getTranslation(`settings.user_detail.${key}`, args);

	const isLocal = computed(() => props.overview.profile.auth_method === 'local');
	const busySession = ref<string | null>(null);
	const passwordOpen = ref(false);
	const password = ref('');
	const savingPassword = ref(false);

	function openPassword() {
		password.value = '';
		passwordOpen.value = true;
	}

	async function savePassword() {
		savingPassword.value = true;
		try {
			await updateAdminUser(props.overview.profile.id, {password: password.value}, '/password');
			store.toast(t('password_success'), {type: 'success'});
			passwordOpen.value = false;
		} catch (e: any) {
			store.toast(t('password_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			savingPassword.value = false;
		}
	}

	async function signOut(session: SessionResponse) {
		busySession.value = session.id;
		try {
			await revokeAdminUserSession(props.overview.profile.id, session.id);
			store.toast(store.getTranslation('settings.sessions.signed_out'), {type: 'success'});
			emit('changed');
		} catch (e: any) {
			store.toast(store.getTranslation('settings.sessions.sign_out_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			busySession.value = null;
		}
	}

	return (
		<View class='shrink min-w-auto block space-y-8' classList={props.classList}>
			<SettingsUsersSection title={t('account_title')} description={t('account_description')} testId='user-account'>
				<View class='grid gap-4 md:grid-cols-2'>
					<View class='shrink block space-y-1.5'>
						<ShadLabel for='user-email'>
							<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_users.field_email')}</Text>
						</ShadLabel>
						<ShadInput
							id='user-email'
							modelValue={props.form.email}
							onUpdateModelValue={($value: any) => {
								props.form.email = $value;
							}}
							type='email'
							autocomplete='off'
							disabled={!props.overview.can_edit}
							testID='user-email'
						/>
					</View>
					<View class='shrink block space-y-1.5'>
						<ShadLabel for='user-username'>
							<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_users.field_username')}</Text>
						</ShadLabel>
						<ShadInput
							id='user-username'
							modelValue={props.form.username}
							onUpdateModelValue={($value: any) => {
								props.form.username = $value;
							}}
							autocomplete='off'
							disabled={!props.overview.can_edit}
							testID='user-username'
						/>
					</View>
				</View>
				<View class='block rounded-lg border border-border text-sm'>
					<View class='border-b border-border last:border-b-0 flex items-center justify-between gap-4 px-3 py-2.5'>
						<Text class='shrink min-w-auto text-muted-foreground'>{t('auth_method')}</Text>
						<Text class='shrink min-w-auto text-foreground' testID='user-auth-method'>
							{isLocal.value ? t('auth_local') : props.overview.profile.auth_method}
						</Text>
					</View>
					<View class='border-b border-border last:border-b-0 flex items-center justify-between gap-4 px-3 py-2.5'>
						<Text class='shrink min-w-auto text-muted-foreground'>{t('status')}</Text>
						<Text class={cx('shrink min-w-auto', props.overview.profile.disabled_at ? 'text-destructive' : 'text-foreground')} testID='user-status'>
							{props.overview.profile.disabled_at
								? t('status_disabled', {date: store.formatDate(props.overview.profile.disabled_at, 'L LT')})
								: t('status_active')}
						</Text>
					</View>
					<View class='border-b border-border last:border-b-0 flex items-center justify-between gap-4 px-3 py-2.5'>
						<Text class='shrink min-w-auto text-muted-foreground'>{t('created')}</Text>
						<Text class='shrink min-w-auto text-foreground'>{store.formatDate(props.overview.profile.created_at, 'L LT')}</Text>
					</View>
					<View class='border-b border-border last:border-b-0 flex items-center justify-between gap-4 px-3 py-2.5'>
						<Text class='min-w-auto shrink-0 text-muted-foreground'>{store.getTranslation('settings.profile.user_id')}</Text>
						<View class='shrink flex min-w-0 items-center gap-2'>
							<Text class='shrink truncate font-mono text-xs text-foreground'>{props.overview.profile.id}</Text>
							<ShadButton
								class='h-7 w-7 shrink-0'
								variant='ghost'
								size='icon'
								accessibilityLabel={t('copy_id')}
								onClick={() => {
									store.copyToClipboard(props.overview.profile.id);
								}}
							>
								<Copy class='h-3.5 w-3.5' />
							</ShadButton>
						</View>
					</View>
				</View>
				<View class='flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3'>
					<View class='block min-w-0 flex-1 basis-64 space-y-0.5'>
						<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
							{t('password_title')}
						</Text>
						<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
							{isLocal.value ? t('password_hint') : t('password_external', {method: props.overview.profile.auth_method})}
						</Text>
					</View>
					<If when={isLocal.value && props.overview.can_edit}>
						<ShadButton class='shrink-0 gap-2' variant='outline' size='sm' testID='user-reset-password' onClick={openPassword}>
							<KeyRound class='h-4 w-4' />
							<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_users.reset_password')}</Text>
						</ShadButton>
					</If>
				</View>
			</SettingsUsersSection>
			<SettingsUsersSection
				title={t('sessions_title')}
				description={t('sessions_description')}
				emptyTitle={props.overview.sessions.length ? undefined : t('sessions_empty')}
				emptyHint={t('sessions_empty_hint')}
				testId='user-sessions'
			>
				<View class='block rounded-lg border border-border bg-card' web={{element: 'ul'}}>
					<Each of={each(props.overview.sessions)} key={session => session.id}>
						{session => (
							<View
								class='border-b border-border last:border-b-0 flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3'
								testID='user-session'
								web={{element: 'li'}}
							>
								<View class='flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted'>
									<MonitorSmartphone class='h-4 w-4 text-muted-foreground' />
								</View>
								<View class='block min-w-0 flex-1 basis-56'>
									<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
										{t(session().is_current ? 'session_yours' : 'session')}
									</Text>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation(`settings.sessions.client.${session().client}`)}
										{' · '}
										{store.getTranslation('settings.sessions.created')}
										{': '}
										{store.formatDate(session().created_at, 'L LT')}
										{' · '}
										{store.getTranslation('settings.sessions.expires')}
										{': '}
										{store.formatDate(session().expires_at, 'L LT')}
									</Text>
								</View>
								<If when={props.overview.can_edit && !session().is_current}>
									<ShadButton
										class='shrink-0'
										variant='outline'
										size='sm'
										disabled={busySession.value === session().id}
										testID='user-session-sign-out'
										onClick={() => {
											signOut(session());
										}}
									>
										<Text class='shrink min-w-auto'>{store.getTranslation('settings.sessions.sign_out')}</Text>
									</ShadButton>
								</If>
							</View>
						)}
					</Each>
				</View>
			</SettingsUsersSection>
			<ShadDialog
				open={passwordOpen.value}
				onUpdateOpen={($value: any) => {
					passwordOpen.value = $value;
				}}
			>
				<ShadDialogContent class='sm:max-w-[420px]'>
					<HtmlForm class='space-y-4' onSubmit={savePassword}>
						<ShadDialogHeader>
							<ShadDialogTitle>
								<Text>{store.getTranslation('settings.admin_users.reset_password')}</Text>
							</ShadDialogTitle>
							<ShadDialogDescription>
								<Text>{t('password_dialog_description', {username: props.overview.profile.username})}</Text>
							</ShadDialogDescription>
						</ShadDialogHeader>
						<View class='block space-y-1.5'>
							<ShadLabel for='user-new-password'>
								<Text class='shrink min-w-auto'>{t('new_password')}</Text>
							</ShadLabel>
							<ShadInput
								id='user-new-password'
								modelValue={password.value}
								onUpdateModelValue={($value: any) => {
									password.value = $value;
								}}
								type='password'
								autocomplete='new-password'
								testID='user-new-password'
							/>
						</View>
						<ShadDialogFooter>
							<ShadButton
								type='button'
								variant='outline'
								onClick={() => {
									passwordOpen.value = false;
								}}
							>
								<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
							</ShadButton>
							<ShadButton type='submit' disabled={savingPassword.value || !password.value} testID='user-password-save'>
								<If when={savingPassword.value}>
									<Loader2 class='h-4 w-4 animate-spin' />
								</If>
								<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
							</ShadButton>
						</ShadDialogFooter>
					</HtmlForm>
				</ShadDialogContent>
			</ShadDialog>
		</View>
	);
}
