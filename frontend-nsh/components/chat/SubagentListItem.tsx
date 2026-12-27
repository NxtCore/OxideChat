import {Text} from 'nsh';
import {cx} from '../../lib/utils';
import {NuxtLink} from '../../lib/nuxt';
import {Bot, Loader2} from '../../lib/icons';
import {useSharedSecondClock} from '../../composables/useSharedSecondClock';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import type {SubagentSummary} from '../../../frontend/types/chat';
import {formatElapsed, subagentStatusClass} from '../../../frontend/utils/subagents';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatSubagentListItem(props: {agent: SubagentSummary; active: boolean} & ComponentProps) {
	const store = useMainStore();
	const chatStore = useChatStore();
	const nowMs = useSharedSecondClock(() => {
		const live = chatStore.subagentLive[props.agent.id];
		return Boolean(live && live.finishedAt == null);
	});

	const status = computed(() => chatStore.subagentStatus(props.agent.id) ?? props.agent.status);
	const elapsed = computed(() => {
		const live = chatStore.subagentLive[props.agent.id];
		if (live) return formatElapsed(live.startedAt, live.finishedAt ?? nowMs.value);
		if (props.agent.finished_at) return formatElapsed(Date.parse(props.agent.created_at), Date.parse(props.agent.finished_at));
		return null;
	});

	return (
		<NuxtLink
			class={cx(
				'ml-6 flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs transition-colors',
				props.active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
			)}
			to={`/chats/${props.agent.id}`}
			testID='sidebar-subagent'
			data-status={status.value}
			accessibilityHint={store.getTranslation(`subagents.status.${status.value}`)}
		>
			<If when={status.value === 'running'} else={<Bot class={cx('h-3 w-3 shrink-0', subagentStatusClass(status.value))} />}>
				<Loader2 class='h-3 w-3 shrink-0 animate-spin text-primary' />
			</If>
			<Text class='flex-1 truncate'>{props.agent.title || props.agent.agent}</Text>
			<If when={elapsed.value}>
				<Text class='shrink-0 tabular-nums opacity-60'>{elapsed.value}</Text>
			</If>
		</NuxtLink>
	);
}
