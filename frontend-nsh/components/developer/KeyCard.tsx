import {View, Text} from 'nsh';
import {renderSlot} from '../../lib/vue';
import {cx} from '../../lib/utils';
import DeveloperKeyStatusBadge from './KeyStatusBadge';
import {ShadButton} from '../../ui';
import {Ban, Gauge, RefreshCw, Wallet} from '../../lib/icons';
import {useMainStore} from '../../stores';
import type {DeveloperKeyDialogsState} from '../../composables/useDeveloperKeyDialogs';
import type {DeveloperKey} from '../../../frontend/types/developer';
import {keyStatus, maskedKey} from '../../utils/developer';
import {formatDateTime} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export default function DeveloperKeyCard(
	props: {
		apiKey: DeveloperKey;
		testId: string;
		dialogs: DeveloperKeyDialogsState;
		/** Whether the limits, budget and rotate actions are offered. */
		editable?: boolean;
	} & ComponentProps
) {
	const store = useMainStore();

	return (
		<View
			class={cx('shrink min-w-auto block rounded-lg border border-border bg-card p-4', keyStatus(props.apiKey) === 'revoked' ? 'opacity-70' : '')}
			testID={props.testId}
			web={{element: 'li'}}
		>
			<View class='flex flex-col gap-3'>
				<View class='shrink block min-w-0 space-y-1'>
					<View class='flex flex-wrap items-center gap-2'>
						<Text class='shrink truncate font-semibold text-foreground'>{props.apiKey.name}</Text>
						<DeveloperKeyStatusBadge apiKey={props.apiKey} />
						{renderSlot(props.badgesSlot)}
					</View>
					<Text class='font-mono text-sm text-muted-foreground' web={{element: 'p'}}>
						{maskedKey(props.apiKey)}
					</Text>
					<View class='block text-xs text-muted-foreground' web={{element: 'p'}}>
						{renderSlot(props.metaSlot)}
					</View>
					<View class='block text-xs text-muted-foreground' web={{element: 'p'}}>
						<Text>
							{store.getTranslation('developer.keys.created', {date: formatDateTime(props.apiKey.created_at)})}
							{' · '}
							{props.apiKey.last_used_at
								? store.getTranslation('developer.keys.last_used', {date: formatDateTime(props.apiKey.last_used_at)})
								: store.getTranslation('developer.keys.never_used')}{' '}
							<If when={props.apiKey.expires_at}>
								{' · '}
								{store.getTranslation('developer.keys.expires', {date: formatDateTime(props.apiKey.expires_at)})}
							</If>
							<If when={props.timestampsExtraSlot}> {renderSlot(props.timestampsExtraSlot)}</If>
						</Text>
					</View>
					{renderSlot(props.hintsSlot)}
				</View>
				<If when={!props.apiKey.revoked_at}>
					<View class='shrink flex flex-wrap items-center gap-2'>
						{renderSlot(props.actionsSlot)}
						<If when={props.editable}>
							<ShadButton
								variant='outline'
								size='sm'
								onClick={() => {
									props.dialogs.limitsTarget = props.apiKey;
								}}
							>
								<Gauge class='h-3.5 w-3.5' />
								<Text class='shrink min-w-auto'>{store.getTranslation('developer.keys.limits')}</Text>
							</ShadButton>
							<ShadButton
								variant='outline'
								size='sm'
								onClick={() => {
									props.dialogs.budgetTarget = props.apiKey;
								}}
							>
								<Wallet class='h-3.5 w-3.5' />
								<Text class='shrink min-w-auto'>{store.getTranslation('developer.keys.budget')}</Text>
							</ShadButton>
							<If when={!props.apiKey.admin_disabled}>
								<ShadButton
									variant='outline'
									size='sm'
									onClick={() => {
										props.dialogs.rotateTarget = props.apiKey;
									}}
								>
									<RefreshCw class='h-3.5 w-3.5' />
									<Text class='shrink min-w-auto'>{store.getTranslation('developer.keys.rotate')}</Text>
								</ShadButton>
							</If>
						</If>
						<ShadButton
							class='text-destructive hover:text-destructive'
							variant='outline'
							size='sm'
							onClick={() => {
								props.dialogs.revokeTarget = props.apiKey;
							}}
						>
							<Ban class='h-3.5 w-3.5' />
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.keys.revoke')}</Text>
						</ShadButton>
					</View>
				</If>
			</View>
		</View>
	);
}
