import {View, Text} from 'nsh';
import {each} from '../../lib/vue';
import DeveloperKeyCard from './KeyCard';
import DeveloperKeyDialogs from './KeyDialogs';
import {ShadButton, ShadBadge} from '../../ui';
import {KeyRound, Plus} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useDeveloperStore} from '../../stores/developerStore';
import type {DeveloperTeamKey} from '../../../frontend/types/developer';
import {reactive, computed} from '../../lib/vue';
import {useDeveloperKeyDialogs} from '../../composables/useDeveloperKeyDialogs';
import type {ComponentProps} from '../../lib/vue';

export default function DeveloperTeamKeys(props: ComponentProps) {
	const store = useMainStore();
	const developer = useDeveloperStore();

	const dialogs = reactive(useDeveloperKeyDialogs());

	const keys = computed<DeveloperTeamKey[]>(() => developer.teamKeys.filter(key => key.service_account || key.user_id !== store.auth.user?.id));

	return (
		<View class='shrink min-w-auto block w-full space-y-4 pt-4' testID='team-keys'>
			<View class='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
				<View class='shrink block'>
					<Text class='text-lg font-semibold text-foreground' role='header' accessibilityLevel={2}>
						{store.getTranslation('developer.service.title')}
					</Text>
					<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('developer.service.description')}
					</Text>
				</View>
				<ShadButton
					size='sm'
					onClick={() => {
						dialogs.createOpen = true;
					}}
				>
					<Plus class='h-4 w-4' />
					<Text class='shrink min-w-auto'>{store.getTranslation('developer.service.create')}</Text>
				</ShadButton>
			</View>
			<If
				when={!keys.value.length}
				else={
					<View class='block space-y-3' web={{element: 'ul'}}>
						<Each of={each(keys.value)} key={apiKey => apiKey.id}>
							{apiKey => (
								<DeveloperKeyCard
									apiKey={apiKey()}
									testId={`team-key-${apiKey().name}`}
									dialogs={dialogs}
									editable={apiKey().service_account}
									badgesSlot={() => (
										<If when={apiKey().service_account}>
											<ShadBadge variant='outline'>
												<Text class='shrink min-w-auto'>{store.getTranslation('developer.service.badge')}</Text>
											</ShadBadge>
										</If>
									)}
									metaSlot={() => (
										<Text>
											{apiKey().team_name}
											{' · '}
											{apiKey().service_account
												? store.getTranslation('developer.service.owner_team')
												: store.getTranslation('developer.service.owner_user', {user: apiKey().owner_username ?? ''})}
											{' · '}
											{apiKey().scopes.join(', ')}
										</Text>
									)}
									hintsSlot={() => (
										<If when={apiKey().admin_disabled}>
											<Text class='text-xs text-destructive' web={{element: 'p'}}>
												{store.getTranslation('developer.keys.admin_disabled_hint')}
											</Text>
										</If>
									)}
								/>
							)}
						</Each>
					</View>
				}
			>
				<View class='flex flex-col items-center gap-2 rounded-lg border border-dashed border-border bg-card py-12 text-center'>
					<KeyRound class='h-8 w-8 text-muted-foreground opacity-60' />
					<Text class='shrink max-w-sm text-sm text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('developer.service.empty')}
					</Text>
				</View>
			</If>
			<DeveloperKeyDialogs dialogs={dialogs} serviceAccount />
		</View>
	);
}
