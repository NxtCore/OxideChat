import {cx} from '../../../lib/utils';
import {View, Text, Scroll} from 'nsh';
import {each, unref} from '../../../lib/vue';
import {HtmlButton, HtmlForm, HtmlA} from '../../../ui/html';
import {ShadLabel, ShadPopover, ShadPopoverTrigger, ShadButton, ShadPopoverContent, ShadInput} from '../../../ui';
import {ChevronsUpDown, Loader2, Search} from '../../../lib/icons';
import type {AssignmentOption} from '../../../../frontend/types/assignments';
import {useMainStore} from '../../../stores';
import type {KnowledgeSearchResponse} from '../../../../frontend/types/generated/KnowledgeSearchResponse';
import {useAssignmentOptions} from '../../../composables/useAssignmentOptions';
import {ref, computed, watch, onMounted} from '../../../lib/vue';
import {searchKnowledgeBase, ragErrorMessage} from '../../../composables/api/rag';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsKnowledgeTestSearch(props: {id: string; canSearchAs?: boolean} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string, params?: Record<string, string>) => store.getTranslation(`knowledge.search.${key}`, params);
	const {users, searchUsers} = useAssignmentOptions();
	const pickerOpen = ref(false);
	const userSearch = ref('');
	const asUser = ref<AssignmentOption | null>(null);
	const searchedAs = ref<AssignmentOption | null>(null);
	const query = ref('');
	const searching = ref(false);
	const result = ref<KnowledgeSearchResponse | null>(null);

	async function run() {
		searching.value = true;
		const as = asUser.value;
		try {
			result.value = await searchKnowledgeBase(props.id, query.value.trim(), as?.id);
			searchedAs.value = as;
		} catch (error: any) {
			store.toast(t('error'), {type: 'error', description: ragErrorMessage(error, '')});
		} finally {
			searching.value = false;
		}
	}

	const explanation = computed(() => {
		const access = result.value?.access;
		const name = searchedAs.value?.label ?? '';
		if (!access) return '';
		if (!access.usable) return t('explain_not_shared', {name});
		if (!access.per_record) return t('explain_all', {name});
		const labels = String(access.labels);
		const held = access.held === 0 ? t('explain_none', {name, labels}) : t('explain_held', {name, held: String(access.held), labels});
		return access.unassigned ? `${held} ${t('explain_unassigned', {count: String(access.unassigned)})}` : held;
	});

	function pickUser(user: AssignmentOption | null) {
		asUser.value = user;
		pickerOpen.value = false;
	}

	watch(userSearch, search => searchUsers(search.trim()));

	onMounted(() => {
		if (props.canSearchAs) searchUsers();
	});

	return (
		<View class='shrink min-w-auto block space-y-4'>
			<View class='block'>
				<Text class='text-base font-semibold text-foreground' role='header' accessibilityLevel={3}>
					{t('title')}
				</Text>
				<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
					{t('description')}
				</Text>
			</View>
			<If when={props.canSearchAs}>
				<View class='block space-y-1'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{t('as')}</Text>
					</ShadLabel>
					<View class='flex flex-wrap items-center gap-2'>
						<ShadPopover
							open={pickerOpen.value}
							onUpdateOpen={($value: any) => {
								pickerOpen.value = $value;
							}}
						>
							<ShadPopoverTrigger asChild>
								<ShadButton class='min-w-48 justify-between' variant='outline' testID='knowledge-search-as'>
									<Text class='shrink min-w-auto'>{asUser.value?.label ?? t('as_me')}</Text>
									<ChevronsUpDown class='h-4 w-4 opacity-50' />
								</ShadButton>
							</ShadPopoverTrigger>
							<ShadPopoverContent class='w-72 space-y-2 p-2' align='start'>
								<ShadInput
									class='h-8 text-sm'
									modelValue={userSearch.value}
									onUpdateModelValue={($value: any) => {
										userSearch.value = $value;
									}}
									placeholder={store.getTranslation('assignments.search')}
									testID='knowledge-search-as-search'
								/>
								<Scroll keyboardShouldPersistTaps='handled' class='max-h-64' contentClass='block' web={{element: 'ul'}}>
									<View class='block' web={{element: 'li'}}>
										<HtmlButton
											class='w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted'
											type='button'
											onClick={() => {
												pickUser(null);
											}}
										>
											<Text>{t('as_me')}</Text>
										</HtmlButton>
									</View>
									<Each of={each(unref(users))} key={user => user.id ?? ''}>
										{user => (
											<View class='block' web={{element: 'li'}}>
												<HtmlButton
													class='w-full truncate rounded px-2 py-1.5 text-left text-sm hover:bg-muted'
													type='button'
													testID={`knowledge-search-as-user-${user().id}`}
													onClick={() => {
														pickUser(user());
													}}
												>
													<Text class='shrink truncate'>{user().label}</Text>
												</HtmlButton>
											</View>
										)}
									</Each>
								</Scroll>
							</ShadPopoverContent>
						</ShadPopover>
						<Text class='shrink min-w-auto text-xs text-muted-foreground'>{t('as_hint')}</Text>
					</View>
				</View>
			</If>
			<HtmlForm class='flex gap-2' onSubmit={run}>
				<ShadInput
					class='flex-1'
					modelValue={query.value}
					onUpdateModelValue={($value: any) => {
						query.value = $value;
					}}
					placeholder={t('placeholder')}
					maxlength='2000'
					testID='knowledge-search-query'
				/>
				<ShadButton type='submit' disabled={!query.value.trim() || searching.value} testID='knowledge-search-run'>
					<If when={searching.value} else={<Search class='h-4 w-4' />}>
						<Loader2 class='h-4 w-4 animate-spin' />
					</If>
					<Text class='shrink min-w-auto'>{t('run')}</Text>
				</ShadButton>
			</HtmlForm>
			<If when={explanation.value}>
				<Text class='text-sm text-muted-foreground' testID='knowledge-search-explanation' web={{element: 'p'}}>
					{explanation.value}
				</Text>
			</If>
			<If
				when={result.value?.error}
				else={
					<If when={result.value && result.value.hits.length === 0}>
						<Text class='text-sm text-muted-foreground' testID='knowledge-search-empty' web={{element: 'p'}}>
							{t('empty')}
						</Text>
					</If>
				}
			>
				<Text class='text-sm text-destructive' testID='knowledge-search-error' web={{element: 'p'}}>
					{store.getTranslation(`rag.store_error.${result.value.error}`)}
				</Text>
			</If>
			<If when={result.value?.hits.length}>
				<View class='block space-y-2' web={{element: 'ol'}}>
					<Each of={each(result.value.hits)} key={(hit, index) => index}>
						{(hit, index) => (
							<View class='block rounded-lg border border-border bg-card p-3' testID='knowledge-search-hit' web={{element: 'li'}}>
								<View class='mb-1 flex flex-wrap items-center gap-2 text-sm'>
									<Text class='shrink min-w-auto font-medium text-foreground'>
										{'['}
										{index() + 1}
										{']'}
									</Text>
									<If
										when={hit().url}
										else={
											<If when={hit().title}>
												<Text class='shrink min-w-auto font-medium text-foreground'>{hit().title}</Text>
											</If>
										}
									>
										<HtmlA class='shrink min-w-auto font-medium text-primary underline' href={hit().url} target='_blank' rel='noopener noreferrer'>
											<Text>{hit().title || hit().url}</Text>
										</HtmlA>
									</If>
									<If when={hit().section}>
										<Text class='shrink min-w-auto text-muted-foreground'>
											{'› '}
											{hit().section}
										</Text>
									</If>
									<If when={hit().page}>
										<Text class='shrink min-w-auto text-xs text-muted-foreground'>{t('page', {page: String(hit().page)})}</Text>
									</If>
									<If when={hit().score != null}>
										<Text class='shrink min-w-auto ml-auto font-mono text-xs text-muted-foreground' accessibilityHint={t('score')}>
											{hit().score.toFixed(3)}
										</Text>
									</If>
								</View>
								<Text class={cx('line-clamp-4 whitespace-pre-line text-sm text-muted-foreground')} web={{element: 'p'}}>
									{hit().text}
								</Text>
							</View>
						)}
					</Each>
				</View>
			</If>
		</View>
	);
}
