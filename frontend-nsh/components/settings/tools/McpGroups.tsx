import {View, Text} from 'nsh';
import {useEmit, each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlButton} from '../../../ui/html';
import {ShadButton} from '../../../ui';
import {Server, ChevronDown, Pencil} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {ShadSwitch as Switch} from '../../../ui';
import type {Tool} from '../../../../frontend/types/tools';
import {ref} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsToolsMcpGroups(
	props: {
		groups: {server_id: string; server_name: string; tools: Tool[]}[];
	} & ComponentProps
) {
	const emit = useEmit(props);

	const store = useMainStore();
	const expanded = ref<Record<string, boolean>>({});

	function toggleExpanded(serverId: string) {
		expanded.value[serverId] = !expanded.value[serverId];
	}

	return (
		<View class='shrink min-w-auto block space-y-3 mb-4'>
			<Text class='text-sm font-medium text-muted-foreground px-1' role='header' accessibilityLevel={3}>
				{store.getTranslation('mcp.manage_title')}
			</Text>
			<Each of={each(props.groups)} key={group => group.server_id}>
				{group => (
					<View class='block rounded-lg border border-border bg-card'>
						<View class='flex items-center gap-2 p-4'>
							<HtmlButton
								class='flex items-center gap-4 min-w-0 flex-1 text-left'
								type='button'
								onClick={() => {
									toggleExpanded(group().server_id);
								}}
							>
								<View class='flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-success/10'>
									<Server class='h-5 w-5 text-success' />
								</View>
								<View class='shrink block min-w-0'>
									<View class='flex items-center gap-2'>
										<Text class='shrink min-w-auto font-medium text-foreground' role='header' accessibilityLevel={3}>
											{group().server_name}
										</Text>
										<View class='shrink min-w-auto inline-flex items-center rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success'>
											<Text class='shrink min-w-auto'>MCP</Text>
										</View>
									</View>
									<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
										{group().tools.length} {store.getTranslation('mcp.discovered_tools')}
									</Text>
								</View>
							</HtmlButton>
							<View class='min-w-auto shrink-0 flex items-center gap-2'>
								<ShadButton
									variant='outline'
									size='sm'
									onClick={() => {
										emit('edit', group().server_id);
									}}
								>
									<Pencil class='h-4 w-4' />
								</ShadButton>
								<ChevronDown
									class={cx('h-4 w-4 text-muted-foreground transition-transform cursor-pointer', expanded.value[group().server_id] ? 'rotate-180' : '')}
									onClick={() => {
										toggleExpanded(group().server_id);
									}}
								/>
							</View>
						</View>
						<If when={expanded.value[group().server_id]}>
							<View class='block border-t border-border'>
								<Each of={each(group().tools)} key={tool => tool.id}>
									{tool => (
										<View class='flex items-center justify-between gap-4 px-4 py-3 border-b border-border/50 last:border-0'>
											<View class='shrink block min-w-0'>
												<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
													{tool().display_name || tool().name}
												</Text>
												<If when={tool().description}>
													<Text class='text-xs text-muted-foreground truncate' web={{element: 'p'}}>
														{tool().description}
													</Text>
												</If>
											</View>
											<Switch modelValue={tool().is_enabled} onUpdateModelValue={(val: boolean) => emit('toggle', tool(), val)} />
										</View>
									)}
								</Each>
							</View>
						</If>
					</View>
				)}
			</Each>
		</View>
	);
}
