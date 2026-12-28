import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import SettingsUsersSection from './Section';
import DeveloperAdminKeyDetailDialog from '../../developer/admin/KeyDetailDialog';
import {ShadBadge, ShadButton} from '../../../ui';
import {Eye, KeyRound} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {AdminKey} from '../../../../frontend/types/gatewayAdmin';
import {ref} from '../../../lib/vue';
import {formatDateTime} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsUsersKeysTab(props: {keys: AdminKey[]} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string, args?: Record<string, string>) => store.getTranslation(`settings.user_detail.${key}`, args);

	const inspectId = ref<string | null>(null);

	return (
		<SettingsUsersSection
			classList={props.classList}
			title={t('keys_title')}
			description={t('keys_description')}
			to='/developer/gateway-admin'
			linkLabel={t('manage_keys')}
			emptyTitle={props.keys.length ? undefined : t('keys_empty')}
			emptyHint={t('keys_empty_hint')}
			testId='user-keys'
		>
			<View class='block rounded-lg border border-border bg-card' web={{element: 'ul'}}>
				<Each of={each(props.keys)} key={apiKey => apiKey.id}>
					{apiKey => (
						<View
							class='border-b border-border last:border-b-0 flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3'
							testID='user-key'
							web={{element: 'li'}}
						>
							<View class='flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10'>
								<KeyRound class='h-4 w-4 text-primary' />
							</View>
							<View class='block min-w-0 flex-1 basis-56'>
								<View class='flex flex-wrap items-center gap-2'>
									<Text class='shrink truncate text-sm font-medium text-foreground'>{apiKey().name}</Text>
									<ShadBadge variant={apiKey().status === 'active' ? 'default' : apiKey().status === 'revoked' ? 'destructive' : 'secondary'}>
										<Text class='shrink min-w-auto'>{store.getTranslation(`developer.status.${apiKey().status}`)}</Text>
									</ShadBadge>
								</View>
								<Text class='truncate text-xs text-muted-foreground' web={{element: 'p'}}>
									<Text class='font-mono'>
										{apiKey().key_prefix}
										{'…'}
										{apiKey().last_four}
									</Text>
									{' · '}
									{apiKey().team_name}
									{' · '}
									{apiKey().last_used_at ? t('key_last_used', {date: formatDateTime(apiKey().last_used_at)}) : t('key_never_used')}
								</Text>
							</View>
							<ShadButton
								class='h-8 w-8 shrink-0'
								variant='ghost'
								size='icon'
								accessibilityLabel={store.getTranslation('developer.admin.keys.inspect')}
								testID='user-key-inspect'
								onClick={() => {
									inspectId.value = apiKey().id;
								}}
							>
								<Eye class='h-4 w-4' />
							</ShadButton>
						</View>
					)}
				</Each>
			</View>
			<DeveloperAdminKeyDetailDialog
				open={!!inspectId.value}
				keyId={inspectId.value}
				onUpdateOpen={() => {
					inspectId.value = null;
				}}
			/>
		</SettingsUsersSection>
	);
}
