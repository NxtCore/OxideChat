import {View, Text} from 'nsh';
import {each} from '../../lib/vue';
import SettingsPage from '../../components/settings/SettingsPage';
import SettingsListSkeleton from '../../components/settings/ListSkeleton';
import {ShadButton} from '../../ui';
import {onMounted, ref} from '../../lib/vue';
import {useMainStore} from '../../stores';
import type {SessionResponse} from '../../../legacy/types/generated/SessionResponse';
import {revokeMySession, mySessions} from '../../composables/api/app';
import {errorMessage} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.sessions', titleFallback: 'Sessions'};

export default function PagesSettingsSessions(props: ComponentProps) {
	const store = useMainStore();

	const sessions = ref<SessionResponse[]>([]);
	const loading = ref(true);
	const busyId = ref<string | null>(null);

	async function signOut(session: SessionResponse) {
		busyId.value = session.id;
		try {
			await revokeMySession(session.id);
			sessions.value = sessions.value.filter(item => item.id !== session.id);
			store.toast(store.getTranslation('settings.sessions.signed_out'), {type: 'success'});
		} catch (e: any) {
			store.toast(store.getTranslation('settings.sessions.sign_out_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			busyId.value = null;
		}
	}

	onMounted(async () => {
		try {
			sessions.value = await mySessions<SessionResponse[]>();
		} catch (e: any) {
			store.toast(store.getTranslation('settings.sessions.load_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			loading.value = false;
		}
	});

	return (
		<SettingsPage title={store.getTranslation('settings.sessions.title')} description={store.getTranslation('settings.sessions.description')}>
			<If
				when={loading.value}
				else={
					<View class='block space-y-3'>
						<Each of={each(sessions.value)} key={session => session.id}>
							{session => (
								<View class='flex items-center justify-between gap-4 rounded-lg border border-border bg-card p-4' testID='session-row'>
									<View class='shrink block min-w-0'>
										<View class='flex items-center gap-2'>
											<Text class='shrink min-w-auto text-sm font-medium text-foreground' web={{element: 'p'}}>
												{store.getTranslation(session().is_current ? 'settings.sessions.current' : 'settings.sessions.other')}
											</Text>
										</View>
										<Text class='mt-0.5 text-xs text-muted-foreground' web={{element: 'p'}} testID='session-client'>
											{store.getTranslation(`settings.sessions.client.${session().client}`)}
										</Text>
										<Text class='mt-0.5 text-xs text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('settings.sessions.created')}
											{': '}
											{store.formatDate(session().created_at, 'L LT')}
											{' · '}
											{store.getTranslation('settings.sessions.expires')}
											{': '}
											{store.formatDate(session().expires_at, 'L LT')}
										</Text>
									</View>
									<If when={!session().is_current}>
										<ShadButton
											variant='outline'
											size='sm'
											disabled={busyId.value === session().id}
											testID='session-sign-out'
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
				}
			>
				<SettingsListSkeleton icon={false} rows={2} />
			</If>
		</SettingsPage>
	);
}
