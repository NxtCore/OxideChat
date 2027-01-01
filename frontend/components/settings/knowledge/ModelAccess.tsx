import {View, Text, Scroll} from 'nsh';
import {useEmit, each, onKeys} from '../../../lib/vue';
import {HtmlLabel} from '../../../ui/html';
import {ShadSkeleton, ShadButton, ShadCheckbox, ShadInput} from '../../../ui';
import {useMainStore} from '../../../stores';
import {matchesWords} from '../../../utils/search';
import type {ModelAccessResponse} from '../../../../legacy/types/generated/ModelAccessResponse';
import type {ModelTargets} from '../../../../legacy/types/generated/ModelTargets';
import {ref, computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsKnowledgeModelAccess(props: {data: ModelAccessResponse | null; form: {models: ModelTargets}; fromFile: boolean} & ComponentProps) {
	const emit = useEmit(props);
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`knowledge.models.${key}`);
	const search = ref('');
	const slug = ref('');
	const targets = computed(() => props.form.models);

	const unrestricted = computed(() => !targets.value.providers.length && !targets.value.upstream_providers.length && !targets.value.models.length);
	const routesUpstream = computed(() => props.data?.providers.some(provider => provider.routes_upstream) ?? false);
	const upstreamOptions = computed(() => [...new Set([...(props.data?.upstream_providers ?? []), ...targets.value.upstream_providers])].sort());
	const visibleModels = computed(() => (props.data?.models ?? []).filter(model => matchesWords(model.name, search.value.trim())));

	function providerName(id: string) {
		return props.data?.providers.find(provider => provider.id === id)?.name ?? '';
	}

	function toggle(list: keyof ModelTargets, value: string, selected: boolean) {
		const rest = props.form.models[list].filter(item => item !== value);
		props.form.models[list] = selected ? [...rest, value] : rest;
	}

	function addSlug() {
		const value = slug.value.trim().toLowerCase();
		if (!/^[a-z0-9\-_./]{1,64}$/.test(value)) return;
		toggle('upstream_providers', value, true);
		slug.value = '';
	}

	return (
		<View class='shrink min-w-auto block space-y-5' testID='knowledge-models'>
			<View class='block space-y-1'>
				<Text class='text-base font-semibold text-foreground' role='header' accessibilityLevel={3}>
					{t('title')}
				</Text>
				<Text class='max-w-prose text-sm text-muted-foreground' web={{element: 'p'}}>
					{t('description')}
				</Text>
			</View>
			<If
				when={!props.data}
				else={
					<View class='block space-y-5'>
						<If when={!props.data.can_edit && !props.fromFile}>
							<Text class='text-sm text-muted-foreground' testID='knowledge-models-admins-only' web={{element: 'p'}}>
								{t('admins_only')}
							</Text>
						</If>
						<If
							when={props.data.removed_targets}
							else={
								<If when={unrestricted.value}>
									<Text
										class='rounded-md border border-dashed border-border px-3 py-2 text-sm text-muted-foreground'
										testID='knowledge-models-unrestricted'
										web={{element: 'p'}}
									>
										{t('unrestricted')}
									</Text>
								</If>
							}
						>
							<View
								class='block space-y-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive'
								testID='knowledge-models-removed'
							>
								<Text web={{element: 'p'}}>{t(props.fromFile ? 'not_known' : 'removed_targets')}</Text>
								<Text>
									<If when={props.data.can_edit}>
										<ShadButton
											type='button'
											size='sm'
											variant='outline'
											testID='knowledge-models-confirm'
											onClick={() => {
												emit('confirm');
											}}
										>
											<Text class='shrink min-w-auto'>{t('confirm_removed')}</Text>
										</ShadButton>
									</If>
								</Text>
							</View>
						</If>
						<View class='block space-y-2' web={{element: 'section'}}>
							<Text class='text-sm font-medium text-foreground' role='header' accessibilityLevel={4}>
								{t('providers')}
							</Text>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{t('providers_hint')}
							</Text>
							<Scroll keyboardShouldPersistTaps='handled' class='max-h-56 rounded-md border border-border' contentClass='block p-1'>
								<Each of={each(props.data.providers)} key={provider => provider.id}>
									{provider => (
										<HtmlLabel
											class='flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent'
											testID={`knowledge-models-provider-${provider().name}`}
										>
											<ShadCheckbox
												disabled={!props.data.can_edit}
												modelValue={targets.value.providers.includes(provider().id)}
												onUpdateModelValue={($event: any) => {
													toggle('providers', provider().id, $event === true);
												}}
											/>
											<Text class='shrink truncate'>{provider().name}</Text>
										</HtmlLabel>
									)}
								</Each>
							</Scroll>
						</View>
						<If when={routesUpstream.value}>
							<View class='block space-y-2' web={{element: 'section'}}>
								<Text class='text-sm font-medium text-foreground' role='header' accessibilityLevel={4}>
									{t('upstream')}
								</Text>
								<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
									{t('upstream_hint')}
								</Text>
								<View class='block rounded-md border border-border'>
									<View class='block border-b border-border p-2'>
										<ShadInput
											class='h-8'
											modelValue={slug.value}
											onUpdateModelValue={($value: any) => {
												slug.value = $value;
											}}
											disabled={!props.data.can_edit}
											placeholder={t('upstream_placeholder')}
											testID='knowledge-models-upstream-input'
											onKeydown={onKeys('enter.prevent', addSlug)}
										/>
									</View>
									<Scroll keyboardShouldPersistTaps='handled' class='max-h-56' contentClass='block p-1'>
										<Each of={each(upstreamOptions.value)} key={option => option}>
											{option => (
												<HtmlLabel class='flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent'>
													<ShadCheckbox
														disabled={!props.data.can_edit}
														modelValue={targets.value.upstream_providers.includes(option())}
														onUpdateModelValue={($event: any) => {
															toggle('upstream_providers', option(), $event === true);
														}}
													/>
													<Text class='shrink truncate'>{option()}</Text>
												</HtmlLabel>
											)}
										</Each>
									</Scroll>
								</View>
							</View>
						</If>
						<View class='block space-y-2' web={{element: 'section'}}>
							<Text class='text-sm font-medium text-foreground' role='header' accessibilityLevel={4}>
								{t('models')}
							</Text>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{t('models_hint')}
							</Text>
							<View class='block rounded-md border border-border'>
								<View class='block border-b border-border p-2'>
									<ShadInput
										class='h-8'
										modelValue={search.value}
										onUpdateModelValue={($value: any) => {
											search.value = $value;
										}}
										placeholder={t('search')}
										testID='knowledge-models-search'
									/>
								</View>
								<Scroll keyboardShouldPersistTaps='handled' class='max-h-72' contentClass='block p-1'>
									<Each of={each(visibleModels.value)} key={model => model.id}>
										{model => (
											<HtmlLabel
												class='flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent'
												testID={`knowledge-models-model-${model().name}`}
											>
												<ShadCheckbox
													disabled={!props.data.can_edit}
													modelValue={targets.value.models.includes(model().id)}
													onUpdateModelValue={($event: any) => {
														toggle('models', model().id, $event === true);
													}}
												/>
												<Text class='min-w-0 flex-1 truncate'>{model().name}</Text>
												<Text class='min-w-auto shrink-0 text-xs text-muted-foreground'>{providerName(model().provider_id)}</Text>
											</HtmlLabel>
										)}
									</Each>
								</Scroll>
							</View>
						</View>
					</View>
				}
			>
				<View class='block space-y-3'>
					<Each of={each(3)} key={n => n}>
						{n => <ShadSkeleton class='h-10 w-full' />}
					</Each>
				</View>
			</If>
		</View>
	);
}
