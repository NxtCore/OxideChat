import {window} from '../../lib/browser';
import {View, Text} from 'nsh';
import {useModel, each, Dynamic} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadInput, ShadButton, ShadDialogFooter} from '../../ui';
import {Check, Copy, Globe, Link2, Loader2, Lock, RefreshCw, Trash2} from '../../lib/icons';
import {createChatShare, getChatShare, revokeChatShare, updateChatShare} from '../../composables/api/shares';
import {useMainStore} from '../../stores';
import type {Chat, ChatShareResponse, ShareVisibility} from '../../../frontend/types/chat';
import {errorMessage} from '../../utils/format';
import {ref, computed, watch} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatShareDialog(
	props: {
		chat: Chat;
	} & ComponentProps
) {
	const VISIBILITIES: {value: ShareVisibility; icon: typeof Lock}[] = [
		{value: 'authenticated', icon: Lock},
		{value: 'public', icon: Globe},
	];

	const open = useModel<boolean>(props, 'open', {default: false});

	const store = useMainStore();
	const share = ref<ChatShareResponse | null>(null);
	const visibility = ref<ShareVisibility>('authenticated');
	const loading = ref(false);
	const busy = ref(false);
	const copied = ref(false);

	const shareUrl = computed(() => (share.value ? `${window.location.origin}/share/${share.value.token}` : ''));

	/** Runs one request, blocks the dialog meanwhile and reports a failure; `false` when it failed. */
	async function run(action: () => Promise<void>, pending = busy): Promise<boolean> {
		pending.value = true;
		try {
			await action();
			return true;
		} catch (e) {
			store.toast(errorMessage(e, store.getTranslation('chat.share.error')), {type: 'error'});
			return false;
		} finally {
			pending.value = false;
		}
	}

	watch(open, isOpen => {
		if (!isOpen) return;
		copied.value = false;
		run(async () => {
			share.value = await getChatShare(props.chat.id);
			visibility.value = share.value?.visibility ?? 'authenticated';
		}, loading);
	});

	async function selectVisibility(next: ShareVisibility) {
		const previous = visibility.value;
		visibility.value = next;
		if (!share.value || share.value.visibility === next) return;
		const changed = await run(async () => {
			share.value = await updateChatShare(props.chat.id, {visibility: next});
		});
		if (!changed) visibility.value = previous;
	}

	async function handleCreate() {
		const created = await run(async () => {
			share.value = await createChatShare(props.chat.id, {visibility: visibility.value});
		});
		if (created) await copyLink();
	}

	async function handleRefresh() {
		await run(async () => {
			share.value = await updateChatShare(props.chat.id, {refresh_snapshot: true});
			store.toast(store.getTranslation('chat.share.refreshed'), {type: 'success'});
		});
	}

	async function handleRevoke() {
		await run(async () => {
			await revokeChatShare(props.chat.id);
			share.value = null;
			store.toast(store.getTranslation('chat.share.revoked'), {type: 'success'});
		});
	}

	async function copyLink() {
		copied.value = await store.copyToClipboard(shareUrl.value);
		if (!copied.value) {
			store.toast(store.getTranslation('chat.share.copy_failed'), {type: 'error'});
			return;
		}
		setTimeout(() => (copied.value = false), 2000);
	}

	return (
		<ShadDialog
			open={open.value}
			onUpdateOpen={($value: any) => {
				open.value = $value;
			}}
		>
			<ShadDialogContent class='sm:max-w-lg' testID='chat-share-dialog'>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation('chat.share.title')}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{store.getTranslation('chat.share.description')}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<If
					when={loading.value}
					else={
						<View class='block space-y-4 py-2'>
							<View class='block space-y-2'>
								<Text class='text-xs font-medium text-muted-foreground' web={{element: 'p'}}>
									{store.getTranslation('chat.share.visibility')}
								</Text>
								<View class='grid grid-cols-1 gap-2 sm:grid-cols-2'>
									<Each of={each(VISIBILITIES)} key={option => option.value}>
										{option => (
											<HtmlButton
												class={cx(
													'border-border shrink flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors',
													visibility.value === option().value ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent'
												)}
												type='button'
												testID={`share-visibility-${option().value}`}
												disabled={busy.value}
												onClick={() => {
													selectVisibility(option().value);
												}}
												accessibilityState={{pressed: visibility.value === option().value}}
											>
												<View class='shrink flex items-center gap-1.5 text-sm font-medium text-foreground'>
													<Dynamic class='h-4 w-4' is={option().icon} accessibilityElementsHidden />
													<Text class='shrink min-w-auto'>{store.getTranslation(`chat.share.visibility_${option().value}`)}</Text>
												</View>
												<Text class='shrink text-xs text-muted-foreground'>
													{store.getTranslation(`chat.share.visibility_${option().value}_desc`)}
												</Text>
											</HtmlButton>
										)}
									</Each>
								</View>
							</View>
							<If when={share.value}>
								<View class='block space-y-3'>
									<View class='flex items-center gap-2'>
										<ShadInput class='font-mono text-xs' modelValue={shareUrl.value} readonly testID='share-url-input' />
										<ShadButton class='shrink-0' type='button' variant='secondary' testID='copy-share-link-btn' onClick={copyLink}>
											<If when={copied.value} else={<Copy class='mr-1.5 h-4 w-4' />}>
												<Check class='mr-1.5 h-4 w-4 text-primary' />
											</If>
											<Text class='shrink min-w-auto'>
												{copied.value ? store.getTranslation('chat.share.copied') : store.getTranslation('chat.share.copy')}
											</Text>
										</ShadButton>
									</View>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('chat.share.snapshot_note')}
									</Text>
								</View>
							</If>
						</View>
					}
				>
					<View class='flex items-center justify-center py-8'>
						<Loader2 class='h-5 w-5 animate-spin text-muted-foreground' />
					</View>
				</If>
				<ShadDialogFooter class='flex-wrap gap-2 sm:justify-between'>
					<If
						when={share.value}
						else={
							<>
								<View class='block' />
								<View class='flex items-center gap-2'>
									<ShadButton
										type='button'
										variant='outline'
										onClick={() => {
											open.value = false;
										}}
									>
										<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
									</ShadButton>
									<ShadButton type='button' disabled={busy.value || loading.value} testID='create-share-btn' onClick={handleCreate}>
										<If when={busy.value} else={<Link2 class='mr-1.5 h-4 w-4' />}>
											<Loader2 class='mr-1.5 h-4 w-4 animate-spin' />
										</If>
										<Text class='shrink min-w-auto'>{store.getTranslation('chat.share.create')}</Text>
									</ShadButton>
								</View>
							</>
						}
					>
						<ShadButton type='button' variant='destructive' size='sm' disabled={busy.value} testID='revoke-share-btn' onClick={handleRevoke}>
							<Trash2 class='mr-1.5 h-4 w-4' />
							<Text class='shrink min-w-auto'>{store.getTranslation('chat.share.revoke')}</Text>
						</ShadButton>
						<View class='flex items-center gap-2'>
							<ShadButton type='button' variant='outline' size='sm' disabled={busy.value} testID='refresh-share-btn' onClick={handleRefresh}>
								<RefreshCw class={cx('mr-1.5 h-4 w-4', busy.value ? 'animate-spin' : '')} />
								<Text class='shrink min-w-auto'>{store.getTranslation('chat.share.refresh')}</Text>
							</ShadButton>
							<ShadButton
								type='button'
								size='sm'
								onClick={() => {
									open.value = false;
								}}
							>
								<Text class='shrink min-w-auto'>{store.getTranslation('common.close')}</Text>
							</ShadButton>
						</View>
					</If>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
