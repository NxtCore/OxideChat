import {View, Text, Scroll} from 'nsh';
import {useEmit, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlLabel} from '../../ui/html';
import {ShadInput, ShadCheckbox} from '../../ui';
import {BookOpen, Database, LockKeyhole, Search} from '../../lib/icons';
import {useMainStore} from '../../stores';
import type {KnowledgeBaseResponse} from '../../../frontend/types/generated/KnowledgeBaseResponse';
import {computed, ref} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatKnowledgeSelector(
	props: {
		options: {base: KnowledgeBaseResponse; selected: boolean; allowed: boolean}[];
		attachedCount: number;
	} & ComponentProps
) {
	const emit = useEmit(props);
	const store = useMainStore();
	const title = computed(() => store.getTranslation('chat.composer.knowledge'));
	const query = ref('');
	const searchable = computed(() => props.options.length > 4);
	const visible = computed(() => {
		const search = query.value.trim().toLowerCase();
		if (!searchable.value || !search) return props.options;
		return props.options.filter(({base}) => [base.name, base.description, base.team_name].some(text => text?.toLowerCase().includes(search)));
	});

	function summary(base: KnowledgeBaseResponse) {
		const scope = base.team_name || store.getTranslation(`knowledge.list.scope_${base.scope}`);
		const source =
			base.mode === 'managed'
				? store.getTranslation('knowledge.list.documents_count', {count: base.document_count})
				: store.getTranslation('knowledge.list.mode_external');
		return `${scope} · ${source}`;
	}

	return (
		<View class='shrink min-w-auto block space-y-2' role='group' accessibilityLabel={title.value} testID='composer-knowledge' web={{element: 'section'}}>
			<View class='flex items-center justify-between gap-2'>
				<Text class='shrink min-w-auto text-sm font-semibold' role='header' accessibilityLevel={3}>
					{title.value}
				</Text>
				<If when={props.attachedCount}>
					<Text
						class='shrink min-w-auto rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary'
						testID='composer-chip-knowledge'
						accessibilityLiveRegion='polite'
					>
						{store.getTranslation('chat.tool_selector.count', {count: props.attachedCount})}
					</Text>
				</If>
			</View>
			<View class='border-border block overflow-hidden rounded-xl border'>
				<If when={searchable.value}>
					<View class='border-border block relative border-b'>
						<Search class='pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground' accessibilityElementsHidden />
						<ShadInput
							class='h-9 rounded-none border-none pl-9 text-sm shadow-none focus-visible:ring-inset'
							modelValue={query.value}
							onUpdateModelValue={($value: any) => {
								query.value = $value;
							}}
							type='search'
							testID='knowledge-filter'
							accessibilityLabel={store.getTranslation('assignments.search')}
							placeholder={store.getTranslation('assignments.search')}
						/>
					</View>
				</If>
				<Scroll keyboardShouldPersistTaps='handled' class='max-h-60 overscroll-contain' contentClass='block'>
					<Each of={each(visible.value)} key={entry => entry.base.id}>
						{entry => (
							<HtmlLabel
								class={cx('flex items-center gap-3 border-b border-border p-3 transition-colors last:border-b-0', [
									entry().allowed || entry().selected ? 'cursor-pointer hover:bg-muted/60' : 'cursor-not-allowed',
									entry().selected && entry().allowed && 'bg-primary/5',
								])}
								testID={`composer-knowledge-${entry().base.name}`}
								data-disabled={!entry().allowed}
							>
								<View
									class={cx(
										'grid size-8 shrink-0 place-items-center rounded-lg',
										entry().selected && entry().allowed ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
									)}
								>
									<If
										when={!entry().allowed}
										else={
											<If when={entry().base.mode === 'read_only'} else={<BookOpen class='size-4' accessibilityElementsHidden />}>
												<Database class='size-4' accessibilityElementsHidden />
											</If>
										}
									>
										<LockKeyhole class='size-4' accessibilityElementsHidden />
									</If>
								</View>
								<View class='block min-w-0 flex-1 space-y-0.5 text-xs text-muted-foreground'>
									<Text class={cx('block text-sm font-medium wrap-anywhere', {'text-foreground': entry().allowed})}>{entry().base.name}</Text>
									<If
										when={!entry().allowed}
										else={
											<>
												<If when={entry().base.description}>
													<Text class='line-clamp-2 wrap-anywhere' accessibilityHint={entry().base.description}>
														{entry().base.description}
													</Text>
												</If>
												<Text class='block wrap-anywhere'>{summary(entry().base)}</Text>
											</>
										}
									>
										<Text class='block'>{store.getTranslation('chat.composer.knowledge_not_allowed')}</Text>
									</If>
								</View>
								<ShadCheckbox
									modelValue={entry().selected}
									disabled={!entry().allowed && !entry().selected}
									accessibilityLabel={entry().base.name}
									onUpdateModelValue={() => {
										emit('toggle', entry().base.id);
									}}
								/>
							</HtmlLabel>
						)}
					</Each>
					<If when={!visible.value.length}>
						<Text class='p-4 text-center text-sm text-muted-foreground' role='status' web={{element: 'p'}}>
							{store.getTranslation('assignments.no_results')}
						</Text>
					</If>
				</Scroll>
			</View>
		</View>
	);
}
