import {navigator, window} from '../../lib/browser';
import {View, Text} from 'nsh';
import {useEmit} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {ShadButton, ShadDialog, ShadDialogTrigger, ShadDialogContent, ShadTooltip, ShadTooltipTrigger, ShadTooltipContent} from '../../ui';
import {Copy, Check, RefreshCw, Info, ChevronLeft, ChevronRight, GitBranch, Swords} from '../../lib/icons';
import ArenaCompareDialog from './ArenaCompareDialog';
import type {ChatMessage} from '../../../frontend/types/chat';
import {useChatStore} from '../../stores/chatStore';
import {useMainStore} from '../../stores';
import {messageMarkdown} from '../../../frontend/utils/interactiveUi';
import {isPersistedMessageId} from '../../../frontend/utils/chatStream';
import {useChatStream} from '../../composables/useChatStream';
import {ref, computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatMessageActions(
	props: {
		message: ChatMessage;
		canRegenerate?: boolean;
		modelName?: string;
		currentIndex?: number;
		siblingCount?: number;
	} & ComponentProps
) {
	const store = useMainStore();

	const emit = useEmit(props);

	const chatStore = useChatStore();
	const {retryTurn} = useChatStream();
	const touch = window.matchMedia('(pointer: coarse)').matches;
	const Details = touch ? ShadDialog : ShadTooltip;
	const DetailsTrigger = touch ? ShadDialogTrigger : ShadTooltipTrigger;
	const DetailsContent = touch ? ShadDialogContent : ShadTooltipContent;
	const copied = ref(false);
	const compareOpen = ref(false);
	const isPersisted = computed(() => isPersistedMessageId(props.message.id));

	async function copyContent() {
		if (!props.message.content) return;
		const text = messageMarkdown(props.message, store.base?.interactive_ui, store.getTranslation);
		await navigator.clipboard.writeText(text);
		copied.value = true;
		setTimeout(() => {
			copied.value = false;
		}, 2000);
	}

	async function handleBranch() {
		if (!chatStore.activeChat) return;
		await chatStore.branchFromMessage(chatStore.activeChat.id, props.message.id);
	}

	function formatCost(cost: string | null): string {
		if (!cost) return '-';
		const value = parseFloat(cost);
		if (value === 0) return '$0';
		if (value < 0.0001) return `$${value.toFixed(6)}`;
		if (value < 0.01) return `$${value.toFixed(4)}`;
		return `$${value.toFixed(2)}`;
	}

	function formatLatency(ms: number | null): string {
		if (!ms) return '-';
		if (ms < 1000) return `${ms}ms`;
		return `${(ms / 1000).toFixed(2)}s`;
	}

	const tokensPerSecond = computed(() => {
		const output = props.message.usage_details.output_tokens;
		const generationMs = props.message.usage_details.generation_ms;
		if (!output || !generationMs) return null;
		const perSecond = output / (generationMs / 1000);
		return perSecond.toLocaleString(undefined, {maximumFractionDigits: perSecond < 10 ? 1 : 0});
	});

	function effortLabel(effort: string): string {
		return store.getTranslation(`chat.reasoning_selector.${effort === 'xhigh' ? 'extra_high' : effort}`);
	}

	function formatTime(timestamp: string): string {
		return new Date(timestamp).toLocaleString();
	}

	return (
		<View class={cx('shrink min-w-auto message-actions flex items-center gap-0.5', props.class)}>
			<If when={props.siblingCount > 1}>
				<ShadButton
					class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
					type='button'
					variant='ghost'
					size='icon'
					accessibilityLabel='Previous version'
					disabled={props.currentIndex <= 1}
					onClick={() => {
						emit('navigate', 'prev');
					}}
				>
					<ChevronLeft class='h-3.5 w-3.5' accessibilityElementsHidden />
				</ShadButton>
				<Text class='shrink min-w-10 text-center text-xs tabular-nums text-muted-foreground select-none'>
					{props.currentIndex}
					{'/'}
					{props.siblingCount}
				</Text>
				<ShadButton
					class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
					type='button'
					variant='ghost'
					size='icon'
					accessibilityLabel='Next version'
					disabled={props.currentIndex >= props.siblingCount}
					onClick={() => {
						emit('navigate', 'next');
					}}
				>
					<ChevronRight class='h-3.5 w-3.5' accessibilityElementsHidden />
				</ShadButton>
				<View class='shrink block w-px h-4 bg-border/50 mx-0.5' />
			</If>
			<ShadTooltip>
				<ShadTooltipTrigger asChild>
					<ShadButton
						class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
						type='button'
						variant='ghost'
						size='icon'
						testID='message-action-copy'
						accessibilityLabel={
							copied.value ? store.getTranslation('chat.message_actions.copied') : store.getTranslation('chat.message_actions.copy_message')
						}
						onClick={copyContent}
					>
						<If when={copied.value} else={<Copy class='h-3.5 w-3.5' accessibilityElementsHidden />}>
							<Check class='h-3.5 w-3.5 text-success' accessibilityElementsHidden />
						</If>
					</ShadButton>
				</ShadTooltipTrigger>
				<ShadTooltipContent side='top' sideOffset={8}>
					<Text class='text-xs' web={{element: 'p'}}>
						{copied.value ? store.getTranslation('chat.message_actions.copied') : store.getTranslation('chat.message_actions.copy_message')}
					</Text>
				</ShadTooltipContent>
			</ShadTooltip>
			<If when={props.canRegenerate}>
				<ShadTooltip>
					<ShadTooltipTrigger asChild>
						<ShadButton
							class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
							type='button'
							variant='ghost'
							size='icon'
							testID='message-action-regenerate'
							accessibilityLabel={store.getTranslation('chat.message_actions.regenerate')}
							onClick={() => {
								retryTurn(props.message.id);
							}}
						>
							<RefreshCw class='h-3.5 w-3.5' accessibilityElementsHidden />
						</ShadButton>
					</ShadTooltipTrigger>
					<ShadTooltipContent side='top' sideOffset={8}>
						<Text class='text-xs' web={{element: 'p'}}>
							{store.getTranslation('chat.message_actions.regenerate')}
						</Text>
					</ShadTooltipContent>
				</ShadTooltip>
			</If>
			<If when={props.message.arena_round_id}>
				<ShadTooltip>
					<ShadTooltipTrigger asChild>
						<ShadButton
							class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
							type='button'
							variant='ghost'
							size='icon'
							testID='message-action-arena'
							accessibilityLabel={store.getTranslation('chat.arena.compare')}
							onClick={() => {
								compareOpen.value = true;
							}}
						>
							<Swords class='h-3.5 w-3.5' accessibilityElementsHidden />
						</ShadButton>
					</ShadTooltipTrigger>
					<ShadTooltipContent side='top' sideOffset={8}>
						<Text class='text-xs' web={{element: 'p'}}>
							{store.getTranslation('chat.arena.compare')}
						</Text>
					</ShadTooltipContent>
				</ShadTooltip>
			</If>
			<If when={!chatStore.activeChat?.subagent && isPersisted.value}>
				<ShadTooltip>
					<ShadTooltipTrigger asChild>
						<ShadButton
							class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
							type='button'
							variant='ghost'
							size='icon'
							testID='message-action-branch'
							accessibilityLabel={store.getTranslation('chat.message_actions.branch_to_new_chat')}
							onClick={handleBranch}
						>
							<GitBranch class='h-3.5 w-3.5' accessibilityElementsHidden />
						</ShadButton>
					</ShadTooltipTrigger>
					<ShadTooltipContent side='top' sideOffset={8}>
						<Text class='text-xs' web={{element: 'p'}}>
							{store.getTranslation('chat.message_actions.branch_to_new_chat')}
						</Text>
					</ShadTooltipContent>
				</ShadTooltip>
			</If>
			<Details>
				<DetailsTrigger asChild>
					<ShadButton
						class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
						type='button'
						variant='ghost'
						size='icon'
						testID='message-action-info'
						accessibilityLabel={store.getTranslation('chat.message_actions.details')}
					>
						<Info class='h-3.5 w-3.5' accessibilityElementsHidden />
					</ShadButton>
				</DetailsTrigger>
				<DetailsContent
					class={touch ? 'max-w-sm p-4' : 'border-border w-64 border bg-popover p-4 text-popover-foreground shadow-md text-wrap'}
					side='top'
					align='start'
					sideOffset={8}
					hideArrow
					testID='message-details'
				>
					<View class='block space-y-3'>
						<Text class={cx('font-medium text-foreground text-sm', touch && 'pr-6')} role='header' accessibilityLevel={4}>
							{store.getTranslation('chat.message_actions.details')}
						</Text>
						<If when={props.modelName}>
							<View class='flex justify-between gap-2 text-xs'>
								<Text class='shrink-0 text-muted-foreground'>{store.getTranslation('chat.message_actions.model')}</Text>
								<Text class={cx('min-w-0 shrink text-right text-foreground font-medium wrap-anywhere')}>{props.modelName}</Text>
							</View>
						</If>
						<If when={props.message.reasoning_details?.effort}>
							<View class='flex justify-between text-xs' testID='message-details-effort'>
								<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.reasoning_effort')}</Text>
								<Text class='shrink min-w-auto text-foreground'>{effortLabel(props.message.reasoning_details.effort)}</Text>
							</View>
						</If>
						<View class='block h-px bg-border' />
						<View class='block space-y-1'>
							<View class='flex justify-between text-xs'>
								<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.input_tokens')}</Text>
								<Text class='shrink min-w-auto text-foreground'>{props.message.usage_details.input_tokens?.toLocaleString() || '-'}</Text>
							</View>
							<If when={props.message.usage_details.cached_input_tokens}>
								<View class='flex justify-between text-xs' testID='message-details-cached'>
									<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.cached_input_tokens')}</Text>
									<Text class='shrink min-w-auto text-foreground'>{props.message.usage_details.cached_input_tokens.toLocaleString()}</Text>
								</View>
							</If>
							<If when={props.message.usage_details.cache_write_tokens}>
								<View class='flex justify-between text-xs'>
									<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.cache_write_tokens')}</Text>
									<Text class='shrink min-w-auto text-foreground'>{props.message.usage_details.cache_write_tokens.toLocaleString()}</Text>
								</View>
							</If>
							<View class='flex justify-between text-xs'>
								<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.output_tokens')}</Text>
								<Text class='shrink min-w-auto text-foreground'>{props.message.usage_details.output_tokens?.toLocaleString() || '-'}</Text>
							</View>
							<If when={props.message.usage_details.reasoning_tokens}>
								<View class='flex justify-between text-xs'>
									<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.reasoning_tokens')}</Text>
									<Text class='shrink min-w-auto text-foreground'>{props.message.usage_details.reasoning_tokens?.toLocaleString()}</Text>
								</View>
							</If>
						</View>
						<View class='block h-px bg-border' />
						<View class='block space-y-1'>
							<View class='flex justify-between text-xs'>
								<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.input_cost')}</Text>
								<Text class='shrink min-w-auto text-foreground whitespace-nowrap'>{formatCost(props.message.cost_details.input)}</Text>
							</View>
							<View class='flex justify-between text-xs'>
								<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.output_cost')}</Text>
								<Text class='shrink min-w-auto text-foreground whitespace-nowrap'>{formatCost(props.message.cost_details.output)}</Text>
							</View>
							<If when={props.message.cost_details.reasoning}>
								<View class='flex justify-between text-xs'>
									<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.reasoning_cost')}</Text>
									<Text class='shrink min-w-auto text-foreground whitespace-nowrap'>{formatCost(props.message.cost_details.reasoning)}</Text>
								</View>
							</If>
							<View class='flex justify-between text-xs font-medium'>
								<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.total_cost')}</Text>
								<Text class='shrink min-w-auto text-primary whitespace-nowrap'>{formatCost(props.message.cost_details.total)}</Text>
							</View>
						</View>
						<View class='block h-px bg-border' />
						<View class='block space-y-1'>
							<If when={props.message.usage_details.time_to_first_token_ms}>
								<View class='flex justify-between text-xs' testID='message-details-ttft'>
									<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.time_to_first_token')}</Text>
									<Text class='shrink min-w-auto text-foreground'>{formatLatency(props.message.usage_details.time_to_first_token_ms)}</Text>
								</View>
							</If>
							<View class='flex justify-between text-xs'>
								<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.response_latency')}</Text>
								<Text class='shrink min-w-auto text-foreground'>{formatLatency(props.message.usage_details.latency_ms)}</Text>
							</View>
							<If when={props.message.usage_details.reasoning_latency_ms}>
								<View class='flex justify-between text-xs'>
									<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.reasoning_latency')}</Text>
									<Text class='shrink min-w-auto text-foreground'>{formatLatency(props.message.usage_details.reasoning_latency_ms)}</Text>
								</View>
							</If>
							<If when={tokensPerSecond.value}>
								<View class='flex justify-between text-xs' testID='message-details-speed'>
									<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.tokens_per_second')}</Text>
									<Text class='shrink min-w-auto text-foreground'>
										{store.getTranslation('chat.message_actions.tokens_per_second_value', {value: tokensPerSecond.value})}
									</Text>
								</View>
							</If>
						</View>
						<If when={props.message.usage_details.finish_reason || (props.message.usage_details.steps ?? 0) > 1}>
							<View class='block h-px bg-border' />
						</If>
						<If when={props.message.usage_details.finish_reason || (props.message.usage_details.steps ?? 0) > 1}>
							<View class='block space-y-1'>
								<If when={props.message.usage_details.finish_reason}>
									<View class='flex justify-between text-xs' testID='message-details-finish'>
										<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.finish_reason')}</Text>
										<Text
											class={cx(
												'shrink min-w-auto',
												props.message.usage_details.finish_reason === 'length' || props.message.usage_details.finish_reason === 'content_filter'
													? 'text-destructive'
													: 'text-foreground'
											)}
										>
											{store.getTranslation(`chat.message_actions.finish_reasons.${props.message.usage_details.finish_reason}`)}
										</Text>
									</View>
								</If>
								<If when={(props.message.usage_details.steps ?? 0) > 1}>
									<View class='flex justify-between text-xs'>
										<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.steps')}</Text>
										<Text class='shrink min-w-auto text-foreground'>{props.message.usage_details.steps}</Text>
									</View>
								</If>
							</View>
						</If>
						<View class='flex justify-between text-xs'>
							<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('chat.message_actions.created')}</Text>
							<Text class='shrink min-w-auto text-foreground'>{formatTime(props.message.created_at)}</Text>
						</View>
					</View>
				</DetailsContent>
			</Details>
			<If when={props.message.arena_round_id}>
				<ArenaCompareDialog
					open={compareOpen.value}
					onUpdateOpen={($value: any) => {
						compareOpen.value = $value;
					}}
					roundId={props.message.arena_round_id}
				/>
			</If>
		</View>
	);
}
