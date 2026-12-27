import {View, Text, Scroll} from 'nsh';
import {useEmit, onKeys, each} from '../../lib/vue';
import {HtmlLabel, HtmlButton} from '../../ui/html';
import {ShadSwitch, ShadLabel, ShadInput, ShadCheckbox} from '../../ui';
import {Plus} from '../../lib/icons';
import {useMainStore} from '../../stores';
import type {UpstreamProviderResponse} from '../../../frontend/types/generated/UpstreamProviderResponse';
import {ref, computed} from '../../lib/vue';
import {slugWithin} from '../../../frontend/utils/providerRouting';
import type {ComponentProps} from '../../lib/vue';

export default function SettingsUpstreamProviderPicker(
	props: {modelValue: string[] | null; providers: UpstreamProviderResponse[]; within?: string[] | null; disabled?: boolean; testId: string} & ComponentProps
) {
	const emit = useEmit(props);

	const store = useMainStore();
	const query = ref('');

	const restricted = computed(() => props.modelValue !== null);

	const options = computed(() => {
		const offered = props.within ? props.providers.filter(provider => slugWithin(props.within ?? [], provider.slug)) : props.providers;
		const listed = new Set(offered.map(provider => provider.slug));
		const extra = [...new Set([...(props.modelValue ?? []), ...(props.within ?? [])])].filter(slug => !listed.has(slug));
		const all: UpstreamProviderResponse[] = [...offered, ...extra.map(slug => ({slug, name: null, headquarters: null, datacenters: []}))];
		return all.sort((a, b) => (a.name || a.slug).localeCompare(b.name || b.slug));
	});

	const visibleOptions = computed(() => {
		const term = query.value.trim().toLowerCase();
		if (!term) return options.value;
		return options.value.filter(option => option.slug.includes(term) || option.name?.toLowerCase().includes(term));
	});

	const customSlug = computed(() => {
		const slug = query.value.trim().toLowerCase();
		if (!/^[a-z0-9\-_./]{1,64}$/.test(slug) || (props.within && !slugWithin(props.within, slug))) return null;
		return options.value.some(option => option.slug === slug) ? null : slug;
	});

	function location(option: UpstreamProviderResponse) {
		if (!option.headquarters && !option.datacenters.length) return '';
		return store.getTranslation('settings.provider_allowlist.location', {
			headquarters: option.headquarters ?? '?',
			datacenters: option.datacenters.join(', ') || '?',
		});
	}

	function isSelected(slug: string) {
		return props.modelValue?.includes(slug) ?? false;
	}

	function setRestricted(value: boolean) {
		emit('update:modelValue', value ? [] : null);
	}

	function toggle(slug: string, selected: boolean) {
		const current = (props.modelValue ?? []).filter(value => value !== slug);
		emit('update:modelValue', selected ? [...current, slug].sort() : current);
	}

	function addTyped() {
		const typed = query.value.trim().toLowerCase();
		const slug =
			customSlug.value ??
			(visibleOptions.value.length === 1 ? visibleOptions.value[0].slug : null) ??
			(options.value.some(option => option.slug === typed) ? typed : null);
		if (!slug) return;
		toggle(slug, true);
		query.value = '';
	}

	return (
		<View class='shrink min-w-auto block space-y-3'>
			<View class='flex items-center gap-3'>
				<ShadSwitch modelValue={restricted.value} disabled={props.disabled} testID={`${props.testId}-restrict`} onUpdateModelValue={setRestricted} />
				<ShadLabel class='text-sm'>
					<Text class='shrink min-w-auto'>{store.getTranslation('settings.provider_allowlist.restrict')}</Text>
				</ShadLabel>
			</View>
			<If when={restricted.value}>
				<View class='block rounded-md border border-border'>
					<View class='flex items-center gap-2 border-b border-border p-2'>
						<ShadInput
							class='h-8'
							modelValue={query.value}
							onUpdateModelValue={($value: any) => {
								query.value = $value;
							}}
							disabled={props.disabled}
							placeholder={store.getTranslation('settings.provider_allowlist.placeholder')}
							testID={`${props.testId}-input`}
							onKeydown={onKeys('enter.prevent', addTyped)}
						/>
						<Text class='min-w-auto shrink-0 text-xs text-muted-foreground' testID={`${props.testId}-count`}>
							{store.getTranslation('settings.provider_allowlist.selected', {count: props.modelValue?.length ?? 0})}
						</Text>
					</View>
					<Scroll keyboardShouldPersistTaps='handled' class='max-h-72' contentClass='block p-1' testID={`${props.testId}-list`}>
						<Each of={each(visibleOptions.value)} key={option => option.slug}>
							{option => (
								<HtmlLabel
									class='flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent'
									testID={`${props.testId}-option-${option().slug}`}
								>
									<ShadCheckbox
										modelValue={isSelected(option().slug)}
										disabled={props.disabled}
										onUpdateModelValue={($event: any) => {
											toggle(option().slug, $event === true);
										}}
									/>
									<Text class='min-w-0 flex-1 truncate'>
										{option().name || option().slug}{' '}
										<If when={option().name && option().name.toLowerCase() !== option().slug}>
											<>
												<View class='h-0 w-1' />
												<Text class='text-xs text-muted-foreground'>{option().slug}</Text>
											</>
										</If>
									</Text>
									<If when={location(option())}>
										<Text class='min-w-auto shrink-0 text-xs text-muted-foreground'>{location(option())}</Text>
									</If>
								</HtmlLabel>
							)}
						</Each>
						<If when={customSlug.value}>
							<HtmlButton
								class='flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent hover:text-foreground'
								type='button'
								disabled={props.disabled}
								testID={`${props.testId}-add`}
								onClick={addTyped}
							>
								<Plus class='h-4 w-4' />
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.provider_allowlist.add_custom', {slug: customSlug.value})}</Text>
							</HtmlButton>
						</If>
						<If when={!visibleOptions.value.length && !customSlug.value}>
							<Text class='px-2 py-1.5 text-xs text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation('settings.provider_allowlist.none_known')}
							</Text>
						</If>
					</Scroll>
				</View>
				<If when={!props.modelValue?.length}>
					<Text class='text-xs text-destructive' testID={`${props.testId}-empty`} web={{element: 'p'}}>
						{store.getTranslation('settings.provider_allowlist.empty')}
					</Text>
				</If>
			</If>
		</View>
	);
}
