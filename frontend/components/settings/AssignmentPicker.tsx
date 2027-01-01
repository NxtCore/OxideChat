import {View, Text, Scroll} from 'nsh';
import {attributes} from '../../lib/page-parts';
import {withDefaults, useEmit, each, unref, Dynamic} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import {
	ShadPopover,
	ShadPopoverTrigger,
	ShadButton,
	ShadPopoverContent,
	ShadInput,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
} from '../../ui';
import {NuxtLink} from '../../lib/nuxt';
import {useIntersectionObserver} from '../../lib/vueuse';
import {Box, Building2, Check, Cpu, Globe, Info, KeyRound, Plus, Shield, SlidersHorizontal, User, X} from '../../lib/icons';
import {useMainStore} from '../../stores';
import type {AssignmentContext} from '../../../legacy/types/generated/AssignmentContext';
import type {AssignmentKind, AssignmentOption, AssignmentRole, AssignmentTarget} from '../../../legacy/types/assignments';
import {ref, watch, computed} from '../../lib/vue';
import {usePagedAssignmentOptions} from '../../composables/usePagedAssignmentOptions';
import type {ComponentProps} from '../../lib/vue';

type ChoiceGroup = {kind: AssignmentKind; options: AssignmentOption[]};

export default function SettingsAssignmentPicker(
	__props: {
		modelValue: AssignmentTarget[];
		options?: AssignmentOption[];
		context?: AssignmentContext;
		kinds?: AssignmentKind[];
		roles?: AssignmentRole[];
		single?: boolean;
		confirm?: boolean;
		disabled?: boolean;
		/** A kind that is only shown, because the targets of it are set elsewhere. */
		lockedKind?: AssignmentKind;
		description?: string;
		describe?: (target: AssignmentOption) => string;
		inheritedHint?: string | ((target: AssignmentTarget) => string | undefined);
		inheritedTo?: string;
		emptyTitle?: string;
		emptyHint?: string;
		note?: string;
		testId?: string;
	} & ComponentProps
) {
	const props = withDefaults(__props, {testId: 'assignments', roles: () => [], options: () => [], kinds: () => []});

	const emit = useEmit(__props);

	const ICONS: Record<AssignmentKind, unknown> = {
		user: User,
		team: Building2,
		role: Shield,
		key: KeyRound,
		model: Box,
		provider: Cpu,
		preset: SlidersHorizontal,
		everyone: Globe,
	};

	const store = useMainStore();
	const t = (key: string, args?: Record<string, string>) => store.getTranslation(`assignments.${key}`, args);

	const open = ref(false);
	const inheritedHintOf = (target: AssignmentTarget) => (typeof props.inheritedHint === 'function' ? props.inheritedHint(target) : props.inheritedHint);
	const search = ref('');
	watch(search, term => emit('search', term.trim()));
	const filter = ref<AssignmentKind | null>(null);
	const provider = ref('all');
	const remote = computed(() => {
		if (!open.value || !props.context) return null;
		return {
			context: props.context,
			kind: filter.value,
			q: search.value.trim(),
			provider_id: filter.value === 'model' && provider.value !== 'all' ? provider.value : undefined,
		};
	});
	const {items, kinds: remoteKinds, providers: modelProviders, total, hasMore, loading, failed, loadMore} = usePagedAssignmentOptions(remote);
	const availableKinds = computed(() => (props.context ? remoteKinds.value : props.kinds));
	const scrollContainer = ref<HTMLElement | null>(null);
	const moreButton = ref<HTMLButtonElement | null>(null);
	watch(remote, () => scrollContainer.value?.scrollTo(0, 0));
	useIntersectionObserver(
		moreButton,
		([entry]) => {
			if (entry?.isIntersecting && entry.target === moreButton.value) loadMore();
		},
		{root: scrollContainer, rootMargin: '64px'}
	);

	const pending = ref<AssignmentOption | null>(null);
	const openKind = ref<AssignmentKind | null>(null);

	const keyOf = (target: AssignmentOption) => (target.id ? `${target.kind}:${target.id}` : target.kind);
	const labels = computed(() => new Map(props.options.map(option => [keyOf(option), option.label])));
	const labelOf = (target: AssignmentOption) => (target.kind === 'everyone' ? t('everyone') : (labels.value.get(keyOf(target)) ?? target.label));
	const matches = (option: AssignmentOption) => labelOf(option).toLowerCase().includes(search.value.trim().toLowerCase());

	const isFixed = (target?: AssignmentTarget) => !!target && (target.inherited || target.owner);
	const isLocked = (target: AssignmentOption) => target.kind === props.lockedKind;
	const canAdd = computed(() => !props.single && !props.disabled);
	const selected = computed(() => new Map(props.modelValue.map(target => [keyOf(target), target])));

	const optionGroups = computed(() => {
		if (props.context) {
			const groups = new Map<AssignmentKind, AssignmentOption[]>();
			const everyone: AssignmentOption = {kind: 'everyone', label: '', id: null};
			if ((!filter.value || filter.value === 'everyone') && availableKinds.value.includes('everyone') && matches(everyone)) groups.set('everyone', [everyone]);
			for (const item of items.value) {
				const group = groups.get(item.kind);
				if (group) group.push(item);
				else groups.set(item.kind, [item]);
			}
			return Array.from(groups, ([kind, options]) => ({kind, options}));
		}
		return props.kinds
			.filter(kind => !filter.value || filter.value === kind)
			.map(kind => ({kind, options: props.options.filter(option => option.kind === kind && matches(option))}))
			.filter(group => group.options.length > 0);
	});

	const assignedGroups = computed(() =>
		(['everyone', 'role', 'team', 'user', 'key', 'model', 'preset', 'provider'] as AssignmentKind[])
			.map(kind => ({kind, targets: props.modelValue.filter(target => target.kind === kind).sort((a, b) => Number(a.inherited) - Number(b.inherited))}))
			.sort((a, b) => Number(b.targets.some(target => target.owner)) - Number(a.targets.some(target => target.owner)))
			.filter(group => group.targets.length > 0)
	);

	const KIND_ORDER: AssignmentKind[] = ['user', 'team', 'role', 'key', 'model', 'preset', 'provider', 'everyone'];

	const current = computed(() => props.modelValue[0] ?? null);
	const activeKind = computed(() => pending.value?.kind ?? openKind.value ?? current.value?.kind ?? null);
	const choiceGroups = computed<ChoiceGroup[]>(() => {
		const known = new Set(props.options.map(keyOf));
		const all: AssignmentOption[] = [...props.modelValue.filter(target => !known.has(keyOf(target))), ...props.options];
		return KIND_ORDER.map(kind => ({kind, options: all.filter(option => option.kind === kind)})).filter(group => group.options.length > 0);
	});

	const isCurrent = (choice: AssignmentOption) => selected.value.has(keyOf(choice));

	function chosenIn(group: ChoiceGroup) {
		const chosen = pending.value ?? (openKind.value ? null : current.value);
		return chosen?.kind === group.kind ? chosen : null;
	}

	function representative(group: ChoiceGroup): AssignmentOption {
		return chosenIn(group) ?? (group.options.length === 1 ? group.options[0]! : {kind: group.kind, id: null, label: ''});
	}

	function reset() {
		pending.value = null;
		openKind.value = null;
	}

	watch(() => props.modelValue, reset);

	function pickGroup(group: ChoiceGroup) {
		reset();
		if (group.options.length === 1) choose(group.options[0]!);
		else if (group.kind !== current.value?.kind) openKind.value = group.kind;
	}

	function selectedKey(group: ChoiceGroup) {
		const chosen = chosenIn(group);
		return chosen ? keyOf(chosen) : undefined;
	}

	function chooseByKey(group: ChoiceGroup, key: string) {
		const option = group.options.find(candidate => keyOf(candidate) === key);
		if (option) choose(option);
	}

	function asTarget(option: AssignmentOption): AssignmentTarget {
		return {
			kind: option.kind,
			id: option.id,
			label: option.label,
			inherited: false,
			owner: false,
			role: option.kind === 'everyone' ? null : (props.roles[0] ?? null),
		};
	}

	function choose(choice: AssignmentOption) {
		if (isCurrent(choice)) reset();
		else if (props.confirm) pending.value = choice;
		else emit('update:modelValue', [asTarget(choice)]);
	}

	function confirmPending() {
		if (pending.value) emit('update:modelValue', [asTarget(pending.value)]);
	}

	function setRole(target: AssignmentTarget, role: AssignmentRole) {
		emit(
			'update:modelValue',
			props.modelValue.map(current => (keyOf(current) === keyOf(target) ? {...current, role} : current))
		);
	}

	function toggle(option: AssignmentOption) {
		const rest = props.modelValue.filter(current => keyOf(current) !== keyOf(option));
		emit('update:modelValue', rest.length === props.modelValue.length ? [...props.modelValue, asTarget(option)] : rest);
	}

	return (
		<View class='shrink min-w-auto block space-y-3' testID={props.testId}>
			<If when={props.description || canAdd.value}>
				<View class='flex flex-wrap items-start justify-between gap-x-6 gap-y-2'>
					<If when={props.description}>
						<Text class='min-w-auto max-w-prose flex-1 basis-64 text-sm text-muted-foreground' web={{element: 'p'}}>
							{props.description}
						</Text>
					</If>
					<If when={canAdd.value}>
						<ShadPopover
							open={open.value}
							onUpdateOpen={($value: any) => {
								open.value = $value;
							}}
						>
							<ShadPopoverTrigger asChild>
								<ShadButton class='shrink-0 gap-2' variant='outline' size='sm' type='button' testID={`${props.testId}-add`}>
									<Plus class='h-4 w-4' />
									<Text class='shrink min-w-auto'>{t('add')}</Text>
								</ShadButton>
							</ShadPopoverTrigger>
							<ShadPopoverContent
								class={cx(
									'max-w-[calc(100vw-1rem)] p-0',
									props.context ? 'flex max-h-[var(--reka-popover-content-available-height)] w-[26rem] flex-col overflow-y-auto' : 'w-80'
								)}
								side={props.context ? 'top' : 'bottom'}
								collisionPadding={8}
								align='end'
							>
								<View class='block space-y-2 border-b border-border p-2'>
									<ShadInput
										class='h-8 text-sm'
										modelValue={search.value}
										onUpdateModelValue={($value: any) => {
											search.value = $value;
										}}
										placeholder={t(props.context && filter.value === 'model' ? 'search_models' : 'search')}
										testID={`${props.testId}-search`}
									/>
									<If when={availableKinds.value.length > 1}>
										<View class='flex flex-wrap gap-1'>
											<Each of={each([null, ...availableKinds.value])} key={kind => kind ?? 'all'}>
												{kind => (
													<HtmlButton
														class={cx(
															'shrink min-w-auto rounded-md px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
															filter.value === kind()
																? 'bg-accent text-accent-foreground'
																: 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
														)}
														type='button'
														testID={`${props.testId}-filter-${kind() ?? 'all'}`}
														onClick={() => {
															filter.value = kind();
														}}
														accessibilityState={{pressed: filter.value === kind()}}
													>
														<Text>{kind() ? t(`kind.${kind()}`) : t('all')}</Text>
													</HtmlButton>
												)}
											</Each>
										</View>
									</If>
									<If when={filter.value === 'model' && unref(modelProviders)?.length}>
										<ShadSelect
											modelValue={provider.value}
											onUpdateModelValue={($value: any) => {
												provider.value = $value;
											}}
										>
											<ShadSelectTrigger class='h-8 w-full text-sm' accessibilityLabel={t('kind.provider')} testID={`${props.testId}-provider`}>
												<ShadSelectValue />
											</ShadSelectTrigger>
											<ShadSelectContent>
												<ShadSelectItem value='all'>
													<Text>{t('all_providers')}</Text>
												</ShadSelectItem>
												<Each of={each(unref(modelProviders))} key={item => item.id}>
													{item => (
														<ShadSelectItem value={item().id}>
															<Text>{item().name}</Text>
														</ShadSelectItem>
													)}
												</Each>
											</ShadSelectContent>
										</ShadSelect>
									</If>
								</View>
								<Scroll
									keyboardShouldPersistTaps='handled'
									class={cx('max-h-64 overscroll-contain', {'min-h-28': props.context})}
									contentClass='block p-1'
									ref={(el: any) => {
										scrollContainer.value = dom(el);
									}}
									testID={`${props.testId}-results`}
								>
									<Each of={each(optionGroups.value)} key={group => group.kind}>
										{group => (
											<>
												<If when={availableKinds.value.length > 1 && !filter.value}>
													<Text class='px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground' web={{element: 'p'}}>
														{t(`kind.${group().kind}`)}
													</Text>
												</If>
												<Each of={each(group().options)} key={option => keyOf(option)}>
													{option => (
														<HtmlButton
															class='flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:pointer-events-none disabled:opacity-60'
															type='button'
															disabled={isLocked(option()) || isFixed(selected.value.get(keyOf(option())))}
															testID={`${props.testId}-option-${keyOf(option())}`}
															onClick={() => {
																toggle(option());
															}}
															accessibilityState={{pressed: selected.value.has(keyOf(option()))}}
														>
															<View
																class={cx(
																	'border-border flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border',
																	selected.value.has(keyOf(option()))
																		? 'border-primary bg-primary text-primary-foreground'
																		: 'border-input'
																)}
															>
																<If when={selected.value.has(keyOf(option()))}>
																	<Check class='h-3 w-3' />
																</If>
															</View>
															<Dynamic class='h-3.5 w-3.5 shrink-0 text-muted-foreground' is={ICONS[option().kind]} />
															<Text class='min-w-0 flex-1 truncate' accessibilityHint={labelOf(option())}>
																{labelOf(option())}
															</Text>
															<If when={isFixed(selected.value.get(keyOf(option())))}>
																<Text class='min-w-auto shrink-0 text-xs text-muted-foreground'>
																	{t(selected.value.get(keyOf(option()))?.owner ? 'owner_badge' : 'inherited_badge')}
																</Text>
															</If>
														</HtmlButton>
													)}
												</Each>
											</>
										)}
									</Each>
									<If
										when={unref(failed)}
										else={
											<If
												when={unref(loading)}
												else={
													<If
														when={unref(hasMore)}
														else={
															<If when={!optionGroups.value.length}>
																<Text class='px-2 py-6 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
																	{t('no_results')}
																</Text>
															</If>
														}
													>
														<HtmlButton
															class='w-full rounded-md p-2 text-sm hover:bg-accent'
															ref={(el: any) => {
																moreButton.value = dom(el);
															}}
															type='button'
															onClick={unref(loadMore)}
														>
															<Text>{t('load_more')}</Text>
														</HtmlButton>
													</If>
												}
											>
												<Text class='p-2 text-center text-sm text-muted-foreground' role='status' web={{element: 'p'}}>
													{t('loading')}
												</Text>
											</If>
										}
									>
										<View class='flex items-center justify-between gap-2 p-2 text-sm'>
											<Text class='shrink min-w-auto' role='alert'>
												{t('load_error')}
											</Text>
											<ShadButton type='button' size='sm' variant='outline' onClick={unref(loadMore)}>
												<Text class='shrink min-w-auto'>{t('retry')}</Text>
											</ShadButton>
										</View>
									</If>
								</Scroll>
								<If when={remote.value && (filter.value === 'model' || unref(total) > unref(items).length) && unref(total) > 1}>
									<Text
										class='border-border shrink-0 border-t px-3 py-2 text-xs text-muted-foreground tabular-nums'
										role='status'
										testID={`${props.testId}-count`}
										web={{element: 'p'}}
									>
										{t(filter.value === 'model' ? 'model_count' : 'result_count', {shown: String(unref(items).length), total: String(unref(total))})}
									</Text>
								</If>
								<If when={props.note}>
									<Text class='border-t border-border px-3 py-2 text-xs text-muted-foreground' web={{element: 'p'}}>
										{props.note}
									</Text>
								</If>
							</ShadPopoverContent>
						</ShadPopover>
					</If>
				</View>
			</If>
			<If
				when={props.single}
				else={
					<If
						when={!props.modelValue.length}
						else={
							<Scroll keyboardShouldPersistTaps='handled' class='max-h-[28rem] rounded-lg border border-border' contentClass='block'>
								<Each of={each(assignedGroups.value)} key={group => group.kind}>
									{group => (
										<View class='block' web={{element: 'section'}}>
											<If when={props.context || availableKinds.value.length > 1}>
												<View
													class='flex items-center justify-between border-b border-border bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground'
													web={{element: 'header'}}
												>
													<Text class='shrink min-w-auto'>{t(`kind.${group().kind}`)}</Text>
													<Text class='shrink min-w-auto tabular-nums'>{group().targets.length}</Text>
												</View>
											</If>
											<View class='block border-b border-border last:border-b-0' web={{element: 'ul'}}>
												<Each of={each(group().targets)} key={target => keyOf(target)}>
													{target => (
														<View
															class='border-b border-border last:border-b-0 flex items-center gap-3 px-3 py-2.5'
															testID={`${props.testId}-row`}
															{...attributes({'data-inherited': target().inherited})}
															web={{element: 'li'}}
														>
															<View class='flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted'>
																<Dynamic class='h-4 w-4 text-muted-foreground' is={ICONS[target().kind]} />
															</View>
															<View class='block min-w-0 flex-1'>
																<View class='flex items-center gap-2'>
																	<Text class='shrink truncate text-sm font-medium text-foreground' testID={`${props.testId}-label`}>
																		{labelOf(target())}
																	</Text>
																	<If when={isFixed(target())}>
																		<Text class='min-w-auto shrink-0 rounded-full border border-border px-1.5 py-0.5 text-xs text-muted-foreground'>
																			{t(target().owner ? 'owner_badge' : 'inherited_badge')}
																		</Text>
																	</If>
																</View>
																<If when={target().inherited || props.describe?.(target())}>
																	<View class='block text-xs text-muted-foreground' web={{element: 'p'}}>
																		<Text>
																			{target().inherited
																				? (inheritedHintOf(target()) ?? t('inherited'))
																				: props.describe?.(target())}{' '}
																			<If when={target().inherited && props.inheritedTo}>
																				<NuxtLink class='text-primary hover:underline' to={props.inheritedTo} inline>
																					<Text>{t('inherited_link')}</Text>
																				</NuxtLink>
																			</If>
																		</Text>
																	</View>
																</If>
															</View>
															<If
																when={props.roles.length && target().role && !props.disabled}
																else={
																	<If when={target().role}>
																		<Text class='min-w-auto shrink-0 text-xs text-muted-foreground' testID={`${props.testId}-role`}>
																			{t(`role.${target().role}`)}
																		</Text>
																	</If>
																}
															>
																<ShadSelect
																	modelValue={target().role}
																	onUpdateModelValue={role => setRole(target(), role as AssignmentRole)}
																>
																	<ShadSelectTrigger
																		class='h-8 w-auto shrink-0 gap-1.5 text-xs'
																		accessibilityLabel={`${t('role.label')}: ${labelOf(target())}`}
																		testID={`${props.testId}-role`}
																	>
																		<ShadSelectValue />
																	</ShadSelectTrigger>
																	<ShadSelectContent align='end'>
																		<Each of={each(props.roles)} key={role => role}>
																			{role => (
																				<ShadSelectItem value={role()} testID={`${props.testId}-role-${role()}`}>
																					<Text>{t(`role.${role()}`)}</Text>
																				</ShadSelectItem>
																			)}
																		</Each>
																	</ShadSelectContent>
																</ShadSelect>
															</If>
															<If when={!props.disabled && !isLocked(target()) && !isFixed(target())}>
																<ShadButton
																	class='h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive'
																	variant='ghost'
																	size='icon'
																	type='button'
																	accessibilityLabel={`${t('remove')}: ${labelOf(target())}`}
																	testID={`${props.testId}-remove`}
																	onClick={() => {
																		toggle(target());
																	}}
																>
																	<X class='h-4 w-4' />
																</ShadButton>
															</If>
														</View>
													)}
												</Each>
											</View>
										</View>
									)}
								</Each>
							</Scroll>
						}
					>
						<View class='block rounded-lg border border-dashed border-border px-4 py-6 text-center' testID={`${props.testId}-empty`}>
							<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
								{props.emptyTitle ?? t('none')}
							</Text>
							<If when={props.emptyHint}>
								<Text class='mx-auto mt-1 max-w-prose text-xs text-muted-foreground' web={{element: 'p'}}>
									{props.emptyHint}
								</Text>
							</If>
						</View>
					</If>
				}
			>
				<View class='block overflow-hidden rounded-lg border border-border' role='radiogroup'>
					<Each of={each(choiceGroups.value)} key={group => group.kind}>
						{group => (
							<View class={cx('border-b border-border last:border-b-0 block transition-colors', activeKind.value === group().kind ? 'bg-accent/50' : '')}>
								<HtmlButton
									class={cx(
										'flex w-full items-start gap-3 px-3 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default',
										[
											props.disabled || activeKind.value === group().kind ? '' : 'hover:bg-accent/30',
											props.disabled && activeKind.value !== group().kind ? 'opacity-60' : '',
										]
									)}
									type='button'
									role='radio'
									disabled={props.disabled}
									testID={
										group().options.length === 1 ? `${props.testId}-option-${keyOf(group().options[0]!)}` : `${props.testId}-kind-${group().kind}`
									}
									onClick={() => {
										pickGroup(group());
									}}
									accessibilityState={{checked: activeKind.value === group().kind}}
								>
									<View
										class={cx(
											'border-border mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border bg-background',
											activeKind.value === group().kind ? 'border-primary' : 'border-muted-foreground/50'
										)}
									>
										<If when={activeKind.value === group().kind}>
											<View class='shrink block h-2 w-2 rounded-full bg-primary' />
										</If>
									</View>
									<Dynamic class='mt-0.5 h-4 w-4 shrink-0 text-muted-foreground' is={ICONS[group().kind]} />
									<View class='block min-w-0 flex-1'>
										<View class='flex flex-wrap items-center gap-2'>
											<Text class='shrink truncate text-sm font-medium text-foreground'>
												{group().options.length === 1 ? labelOf(group().options[0]!) : t(`kind_one.${group().kind}`)}
											</Text>
											<If when={current.value?.kind === group().kind && activeKind.value !== group().kind}>
												<Text class='shrink min-w-auto rounded-full border border-border px-1.5 py-0.5 text-xs text-muted-foreground'>
													{t('current')}
												</Text>
											</If>
										</View>
										<If when={props.describe}>
											<Text class='mt-0.5 block text-xs text-muted-foreground'>{props.describe(representative(group()))}</Text>
										</If>
									</View>
								</HtmlButton>
								<If when={group().options.length > 1 && activeKind.value === group().kind}>
									<View class='block pb-3 pl-[4.25rem] pr-3'>
										<ShadSelect
											modelValue={selectedKey(group())}
											disabled={props.disabled}
											onUpdateModelValue={key => chooseByKey(group(), String(key))}
										>
											<ShadSelectTrigger class='w-full max-w-sm bg-background' testID={`${props.testId}-select`}>
												<ShadSelectValue placeholder={t('choose_one')} />
											</ShadSelectTrigger>
											<ShadSelectContent>
												<Each of={each(group().options)} key={option => keyOf(option)}>
													{option => (
														<ShadSelectItem value={keyOf(option())} testID={`${props.testId}-option-${keyOf(option())}`}>
															<Text>{labelOf(option())}</Text>
														</ShadSelectItem>
													)}
												</Each>
											</ShadSelectContent>
										</ShadSelect>
									</View>
								</If>
							</View>
						)}
					</Each>
				</View>
				<If when={pending.value}>
					<View
						class='flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2'
						testID={`${props.testId}-pending`}
					>
						<Text class='min-w-0 flex-1 basis-48 text-sm text-foreground' web={{element: 'p'}}>
							{t('move_confirm', {from: labelOf(current.value ?? pending.value), to: labelOf(pending.value)})}
						</Text>
						<View class='min-w-auto flex shrink-0 gap-2'>
							<ShadButton variant='ghost' size='sm' type='button' onClick={reset}>
								<Text class='shrink min-w-auto'>{t('cancel')}</Text>
							</ShadButton>
							<ShadButton size='sm' type='button' testID={`${props.testId}-confirm`} onClick={confirmPending}>
								<Text class='shrink min-w-auto'>{t('move')}</Text>
							</ShadButton>
						</View>
					</View>
				</If>
			</If>
			<If when={props.note && (props.single || !canAdd.value)}>
				<View class='flex items-start gap-1.5 text-xs text-muted-foreground' web={{element: 'p'}}>
					<Info class='mt-0.5 h-3.5 w-3.5 shrink-0' />
					<Text class='shrink min-w-auto max-w-prose'>{props.note}</Text>
				</View>
			</If>
		</View>
	);
}
