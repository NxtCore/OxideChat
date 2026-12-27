import {View, Text, Scroll} from 'nsh';
import {useEmit, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {Markup} from '../../ui/html';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription} from '../../ui';
import {Loader2} from '../../lib/icons';
import {useChatStore} from '../../stores/chatStore';
import {useMainStore} from '../../stores';
import {useMarkdown} from '../../composables/useMarkdown';
import type {ArenaRoundResponse} from '../../../frontend/types/presets';
import {ref, watch} from '../../lib/vue';
import {errorMessage} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export default function ChatArenaCompareDialog(props: {open: boolean; roundId: string} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const chatStore = useChatStore();
	const {renderComplete} = useMarkdown();
	const round = ref<ArenaRoundResponse | null>(null);

	watch(
		() => props.open,
		async open => {
			const chatId = chatStore.activeChat?.id;
			if (!open || round.value || !chatId) return;
			try {
				round.value = await chatStore.fetchArenaRound(chatId, props.roundId);
			} catch (e: any) {
				store.toast(store.getTranslation('chat.arena.load_error'), {type: 'error', description: errorMessage(e, '')});
				emit('update:open', false);
			}
		}
	);

	return (
		<ShadDialog open={props.open} onUpdateOpen={value => emit('update:open', value)}>
			<ShadDialogContent class='sm:max-w-5xl'>
				<View class='grid gap-4' testID='arena-compare-dialog'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('chat.arena.compare_title')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{store.getTranslation('chat.arena.compare_description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<If
						when={!round.value}
						else={
							<Scroll
								keyboardShouldPersistTaps='handled'
								class={cx('shrink max-h-[70vh]', round.value.candidates.length % 2 ? 'md:grid-cols-3' : 'md:grid-cols-2')}
								contentClass='grid gap-3'
							>
								<Each of={each(round.value.candidates)} key={candidate => candidate.message_id}>
									{candidate => (
										<View
											class={cx(
												'border-border shrink flex min-w-0 flex-col gap-2 rounded-xl border p-3',
												candidate().message_id === round.value.winner_message_id ? 'border-primary' : 'border-border'
											)}
											testID='arena-compare-answer'
										>
											<View class='shrink flex items-center justify-between gap-2'>
												<Text class='shrink truncate text-sm font-semibold text-foreground' testID='arena-compare-model'>
													{candidate().model_name ?? candidate().label}
												</Text>
												<If when={candidate().message_id === round.value.winner_message_id}>
													<Text
														class='shrink min-w-auto rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary'
														testID='arena-compare-picked'
													>
														{store.getTranslation('chat.arena.picked')}
													</Text>
												</If>
											</View>
											<Markup class='shrink prose prose-sm dark:prose-invert max-w-none' html={renderComplete(candidate().content)} />
										</View>
									)}
								</Each>
							</Scroll>
						}
					>
						<View class='shrink flex justify-center py-8 text-muted-foreground'>
							<Loader2 class='h-5 w-5 animate-spin' />
						</View>
					</If>
				</View>
			</ShadDialogContent>
		</ShadDialog>
	);
}
