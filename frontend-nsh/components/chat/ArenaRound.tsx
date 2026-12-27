import {attributes} from '../../lib/page-parts';
import {View, Text} from 'nsh';
import {each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {ShadButton} from '../../ui';
import {Check, Swords} from '../../lib/icons';
import MessageItem from './MessageItem';
import {useChatStore} from '../../stores/chatStore';
import {useMainStore} from '../../stores';
import {isPersistedMessageId} from '../../../frontend/utils/chatStream';
import type {ArenaCandidate, ArenaRoundState} from '../../../frontend/types/chat';
import {ref, computed} from '../../lib/vue';
import {errorMessage} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export default function ChatArenaRound(props: {round: ArenaRoundState} & ComponentProps) {
	const store = useMainStore();
	const chatStore = useChatStore();
	const picking = ref(false);
	const winnerId = ref<string | null>(null);

	const columns = computed(() => (props.round.candidates.length % 2 ? 'md:grid-cols-3' : 'md:grid-cols-2'));

	function canPick(candidate: ArenaCandidate): boolean {
		return !chatStore.isStreaming && isPersistedMessageId(candidate.message.id);
	}

	function isWinner(candidate: ArenaCandidate): boolean {
		return props.round.decided && candidate.message.id === winnerId.value;
	}

	async function pick(candidate: ArenaCandidate) {
		const chatId = chatStore.activeChat?.id;
		if (!chatId) return;
		picking.value = true;
		try {
			winnerId.value = candidate.message.id;
			const revealed = await chatStore.pickArenaAnswer(chatId, candidate.message.id);
			const winner = revealed?.candidates.find(item => item.message_id === revealed.winner_message_id);
			if (winner?.model_name) store.toast(store.getTranslation('chat.arena.picked_model', {label: winner.label, model: winner.model_name}), {type: 'success'});
		} catch (e: any) {
			store.toast(store.getTranslation('chat.arena.pick_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			picking.value = false;
		}
	}

	return (
		<View class='shrink min-w-auto block space-y-3' testID='arena-round' {...attributes({'data-decided': props.round.decided})}>
			<View class='flex items-center gap-2 text-sm text-muted-foreground'>
				<Swords class='h-4 w-4 text-primary' />
				<Text class='shrink min-w-auto'>{store.getTranslation(props.round.decided ? 'chat.arena.revealed' : 'chat.arena.pick_hint')}</Text>
			</View>
			<View class={cx('grid gap-3', columns.value)}>
				<Each of={each(props.round.candidates)} key={(candidate, index) => index}>
					{(candidate, index) => (
						<View
							class={cx(
								'border-border shrink flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-3',
								isWinner(candidate()) ? 'border-primary ring-2 ring-primary/30' : 'border-border'
							)}
							testID={`arena-candidate-${index()}`}
						>
							<View class='shrink flex items-center justify-between gap-2'>
								<Text class='shrink min-w-auto text-sm font-semibold text-foreground'>
									{store.getTranslation('chat.arena.answer', {label: candidate().label})}
								</Text>
								<If when={candidate().model_name}>
									<Text class='shrink truncate text-xs text-muted-foreground' testID='arena-candidate-model'>
										{candidate().model_name}
									</Text>
								</If>
							</View>
							<MessageItem class='min-w-0 flex-1' message={candidate().message} blind />
							<If
								when={!props.round.decided}
								else={
									<If when={isWinner(candidate())}>
										<Text class='shrink self-start rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary'>
											{store.getTranslation('chat.arena.picked')}
										</Text>
									</If>
								}
							>
								<ShadButton
									testID={`arena-pick-${index()}`}
									size='sm'
									disabled={!canPick(candidate()) || picking.value}
									onClick={() => {
										pick(candidate());
									}}
								>
									<Check class='h-4 w-4' />
									<Text class='shrink min-w-auto'>{store.getTranslation('chat.arena.pick')}</Text>
								</ShadButton>
							</If>
						</View>
					)}
				</Each>
			</View>
		</View>
	);
}
