import {cx} from '../../lib/utils';
import {navigator} from '../../lib/browser';
import {View, Text} from 'nsh';
import {useEmit, Dynamic} from '../../lib/vue';
import DeveloperEndpoints from './Endpoints';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadButton, ShadCheckbox, ShadLabel, ShadDialogFooter} from '../../ui';
import {Check, Copy} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {ref, watch} from '../../lib/vue';
import {formatDateTime} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export default function DeveloperKeyRevealDialog(
	props: {
		open: boolean;
		token: string;
		title: string;
		previousExpiresAt?: string | null;
	} & ComponentProps
) {
	const emit = useEmit(props);

	const store = useMainStore();
	const confirmed = ref(false);
	const copied = ref(false);

	watch(
		() => props.open,
		value => {
			if (value) {
				confirmed.value = false;
				copied.value = false;
			}
		}
	);

	function onOpenChange(value: boolean) {
		if (value || confirmed.value) emit('update:open', value);
	}

	async function copy() {
		await navigator.clipboard.writeText(props.token);
		copied.value = true;
	}

	return (
		<ShadDialog open={props.open} onUpdateOpen={onOpenChange}>
			<ShadDialogContent class='sm:max-w-[520px]' onInteractOutside={() => {}} onEscapeKeyDown={() => {}}>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation(props.title)}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{store.getTranslation('developer.reveal.description')}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<View class='block space-y-4 py-2'>
					<View class='flex items-start gap-2 rounded-md border border-border bg-muted/40 p-3'>
						<Text class={cx('font-mono min-w-0 flex-1 break-all text-sm text-foreground')} testID='revealed-token'>
							{props.token}
						</Text>
						<ShadButton class='shrink-0' variant='outline' size='sm' onClick={copy}>
							<Dynamic class='h-4 w-4' is={copied.value ? Check : Copy} />
							<Text class='shrink min-w-auto'>{store.getTranslation(copied.value ? 'common.copied' : 'developer.reveal.copy')}</Text>
						</ShadButton>
					</View>
					<If when={props.previousExpiresAt}>
						<Text class='rounded-md border border-border bg-muted/30 p-3 text-sm text-muted-foreground' web={{element: 'p'}}>
							{store.getTranslation('developer.reveal.old_key_expires', {date: formatDateTime(props.previousExpiresAt)})}
						</Text>
					</If>
					<DeveloperEndpoints />
					<View class='flex items-start gap-3'>
						<ShadCheckbox
							class='mt-0.5'
							id='reveal-confirm'
							modelValue={confirmed.value}
							onUpdateModelValue={($value: any) => {
								confirmed.value = $value;
							}}
						/>
						<ShadLabel class='cursor-pointer leading-snug' for='reveal-confirm'>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.reveal.confirm')}</Text>
						</ShadLabel>
					</View>
				</View>
				<ShadDialogFooter>
					<ShadButton
						disabled={!confirmed.value}
						onClick={() => {
							emit('update:open', false);
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation('common.close')}</Text>
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
