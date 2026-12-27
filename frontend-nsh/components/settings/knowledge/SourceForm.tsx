import {View, Text, Scroll} from 'nsh';
import {useModel, each} from '../../../lib/vue';
import {
	ShadFormField,
	ShadLabel,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadInput,
	ShadButton,
	ShadFormFieldDescription,
} from '../../../ui';
import {NuxtLink} from '../../../lib/nuxt';
import {Info, X} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import DefaultModelPicker from '../DefaultModelPicker';
import type {CollectionInfo} from '../../../../frontend/types/generated/CollectionInfo';
import type {ConnectionResponse} from '../../../../frontend/types/generated/ConnectionResponse';
import type {Distance} from '../../../../frontend/types/generated/Distance';
import type {ExternalView} from '../../../../frontend/types/generated/ExternalView';
import type {StoreError} from '../../../../frontend/types/generated/StoreError';
import {parseFilterValue, sampleValue} from '../../../../frontend/utils/knowledge';
import {ref, computed, watch, onMounted, readonly} from '../../../lib/vue';
import {testRagConnection, inspectCollection, ragErrorMessage, ragSetup} from '../../../composables/api/rag';
import {errorMessage} from '../../../utils/format';
import {adminModelsPath} from '../../../composables/api/models';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsKnowledgeSourceForm(props: {readonly?: boolean} & ComponentProps) {
	const NONE = '__none';
	const DEFAULT_VECTOR = '__default';
	const FIELDS = ['text', 'title', 'url', 'section'] as const;
	const DISTANCES: Distance[] = ['cosine', 'dot', 'euclid', 'manhattan'];
	const ACCESS_FIELD = 'oxide_access';
	const EVERYONE = 'everyone';
	const PER_RECORD = 'per_record';

	const view = useModel<ExternalView>(props, 'modelValue', {required: true});

	const store = useMainStore();
	const t = (key: string, params?: Record<string, string>) => store.getTranslation(`knowledge.source.${key}`, params);

	const connections = ref<ConnectionResponse[]>([]);
	const collections = ref<string[]>([]);
	const info = ref<CollectionInfo | null>(null);
	const storeError = ref<StoreError | null>(null);
	const filterRows = ref<{field: string; value: string}[]>([]);

	const connectionName = computed(() => connections.value.find(connection => connection.id === view.value.connection_id)?.name ?? view.value.connection_id);
	const filterFields = computed(() => [...new Set([...(info.value?.fields ?? []), ...filterRows.value.map(row => row.field).filter(Boolean)])]);
	const kind = computed(() => connections.value.find(connection => connection.id === view.value.connection_id)?.kind);
	const collectionNames = computed(() => [...new Set([...collections.value, ...(view.value.collection ? [view.value.collection] : [])])]);
	const accessFields = computed(() => [...new Set([ACCESS_FIELD, ...(info.value?.fields ?? []), ...(view.value.access ? [view.value.access] : [])])]);
	const vectorSize = computed(() => info.value?.vectors.find(vector => vector.name === view.value.vector_name)?.size ?? null);
	const embeddingModel = computed({
		get: () => view.value.embedding.model_id || null,
		set: (value: string | null) => (view.value.embedding.model_id = value ?? ''),
	});
	const dimensions = computed({
		get: () => view.value.embedding.dimensions ?? undefined,
		set: (value: number | string | undefined) => (view.value.embedding.dimensions = typeof value === 'number' && value > 0 ? value : null),
	});

	const rowsOf = (filter: ExternalView['filter']) => filter.map(condition => ({field: condition.field, value: String(condition.value)}));

	watch(
		filterRows,
		rows => {
			if (JSON.stringify(rows) === JSON.stringify(rowsOf(view.value.filter))) return;
			view.value.filter = rows
				.filter(row => row.field && row.value.trim())
				.map(row => ({field: row.field, value: parseFilterValue(row.value, sampleValue(info.value?.sample ?? [], row.field))}));
		},
		{deep: true}
	);

	function setField(field: (typeof FIELDS)[number], value: string) {
		if (field === 'text') view.value.fields.text = value === NONE ? '' : value;
		else view.value.fields[field] = value === NONE ? null : value;
	}

	function setAccessMode(mode: string) {
		view.value.access = mode === PER_RECORD ? (view.value.access ?? ACCESS_FIELD) : null;
	}

	function pickVector(value: string) {
		view.value.vector_name = value === DEFAULT_VECTOR ? null : value;
		const vector = info.value?.vectors.find(candidate => candidate.name === view.value.vector_name);
		if (vector?.distance) view.value.distance = vector.distance;
	}

	async function loadCollections() {
		storeError.value = null;
		collections.value = [];
		try {
			const result = await testRagConnection(view.value.connection_id);
			collections.value = result.collections;
			storeError.value = result.error;
		} catch (error: any) {
			store.toast(t('load_error'), {type: 'error', description: errorMessage(error, '')});
		}
	}

	async function inspect() {
		if (!view.value.connection_id || !view.value.collection) return;
		try {
			const result = await inspectCollection(view.value.connection_id, {collection: view.value.collection, filter: view.value.filter});
			storeError.value = result.error;
			info.value = result.collection;
		} catch (error: any) {
			store.toast(t('load_error'), {type: 'error', description: ragErrorMessage(error, '')});
		}
	}

	function resetCollection() {
		Object.assign(view.value, {vector_name: null, filter: [], access: null, fields: {text: '', title: null, url: null, section: null}});
		filterRows.value = [];
		info.value = null;
	}

	async function pickConnection(id: string) {
		Object.assign(view.value, {connection_id: id, collection: ''});
		resetCollection();
		await loadCollections();
	}

	async function pickCollection(name: string) {
		if (name === view.value.collection) return;
		view.value.collection = name;
		resetCollection();
		await inspect();
		const first = info.value?.vectors[0];
		if (first && !info.value?.vectors.some(vector => vector.name === view.value.vector_name)) pickVector(first.name ?? DEFAULT_VECTOR);
		if (view.value.access === null && info.value?.sample.some(record => typeof record === 'object' && record !== null && ACCESS_FIELD in record))
			view.value.access = ACCESS_FIELD;
	}

	async function loadSource() {
		filterRows.value = rowsOf(view.value.filter);
		info.value = null;
		collections.value = [];
		if (view.value.connection_id && !props.readonly) {
			await loadCollections();
			await inspect();
		}
	}

	watch(() => view.value, loadSource);

	onMounted(async () => {
		try {
			connections.value = (await ragSetup()).connections.filter(connection => props.readonly || connection.mode === 'read_only');
		} catch (error: any) {
			store.toast(t('load_error'), {type: 'error', description: errorMessage(error, '')});
		}
		await loadSource();
	});

	return (
		<If
			when={readonly}
			else={
				<View class='shrink min-w-auto block space-y-6' testID='knowledge-source' classList={props.classList}>
					<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
						{t('intro')}
					</Text>
					<ShadFormField class='space-y-2'>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{t('step_connection')}</Text>
						</ShadLabel>
						<If
							when={connections.value.length === 0}
							else={
								<ShadSelect
									modelValue={view.value.connection_id || undefined}
									onUpdateModelValue={($event: any) => {
										pickConnection(String($event));
									}}
								>
									<ShadSelectTrigger testID='knowledge-source-connection'>
										<ShadSelectValue placeholder={t('pick')} />
									</ShadSelectTrigger>
									<ShadSelectContent>
										<Each of={each(connections.value)} key={connection => connection.id}>
											{connection => (
												<ShadSelectItem value={connection().id}>
													<Text>{connection().name}</Text>
												</ShadSelectItem>
											)}
										</Each>
									</ShadSelectContent>
								</ShadSelect>
							}
						>
							<View class='block text-sm text-muted-foreground' testID='knowledge-source-no-connections' web={{element: 'p'}}>
								<Text>
									{t('no_connections')}{' '}
									<NuxtLink class='text-primary underline' to='/settings/tools/knowledge' inline>
										<Text>{t('to_setup')}</Text>
									</NuxtLink>
								</Text>
							</View>
						</If>
					</ShadFormField>
					<If when={view.value.connection_id}>
						<ShadFormField class='space-y-2'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{t('step_collection')}</Text>
							</ShadLabel>
							<If when={storeError.value}>
								<Text class='text-sm text-destructive' role='alert' testID='knowledge-source-error' web={{element: 'p'}}>
									{store.getTranslation(`rag.store_error.${storeError.value}`)}
								</Text>
							</If>
							<ShadSelect
								modelValue={view.value.collection || undefined}
								onUpdateModelValue={($event: any) => {
									pickCollection(String($event));
								}}
							>
								<ShadSelectTrigger testID='knowledge-source-collection'>
									<ShadSelectValue placeholder={t('pick')} />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<Each of={each(collectionNames.value)} key={name => name}>
										{name => (
											<ShadSelectItem value={name()}>
												<Text>{name()}</Text>
											</ShadSelectItem>
										)}
									</Each>
								</ShadSelectContent>
							</ShadSelect>
						</ShadFormField>
					</If>
					<If when={view.value.collection}>
						<View class='block space-y-2' web={{element: 'section'}}>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{t('step_filter')}</Text>
							</ShadLabel>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{t('filter_hint')}
							</Text>
							<Each of={each(filterRows.value)} key={(condition, index) => index}>
								{(condition, index) => (
									<View class='flex items-center gap-2'>
										<ShadSelect
											modelValue={condition().field}
											onUpdateModelValue={($value: any) => {
												condition().field = $value;
											}}
										>
											<ShadSelectTrigger
												class='w-48'
												accessibilityLabel={`${t('step_filter')} field ${index() + 1}`}
												testID={`knowledge-source-filter-field-${index()}`}
											>
												<ShadSelectValue placeholder={t('pick')} />
											</ShadSelectTrigger>
											<ShadSelectContent>
												<Each of={each(filterFields.value)} key={path => path}>
													{path => (
														<ShadSelectItem value={path()}>
															<Text>{path()}</Text>
														</ShadSelectItem>
													)}
												</Each>
											</ShadSelectContent>
										</ShadSelect>
										<Text class='shrink min-w-auto text-sm text-muted-foreground'>{'='}</Text>
										<ShadInput
											class='flex-1'
											modelValue={condition().value}
											onUpdateModelValue={($value: any) => {
												condition().value = $value;
											}}
											accessibilityLabel={`${t('step_filter')} value ${index() + 1}`}
											testID={`knowledge-source-filter-value-${index()}`}
										/>
										<ShadButton
											variant='ghost'
											size='icon'
											accessibilityHint={t('filter_remove')}
											accessibilityLabel={t('filter_remove')}
											onClick={() => {
												filterRows.value.splice(index(), 1);
											}}
										>
											<X class='h-4 w-4' accessibilityElementsHidden />
										</ShadButton>
									</View>
								)}
							</Each>
							<View class='flex gap-2'>
								<ShadButton
									variant='outline'
									size='sm'
									testID='knowledge-source-filter-add'
									onClick={() => {
										filterRows.value.push({field: '', value: ''});
									}}
								>
									<Text class='shrink min-w-auto'>{t('filter_add')}</Text>
								</ShadButton>
								<ShadButton variant='outline' size='sm' testID='knowledge-source-filter-apply' onClick={inspect}>
									<Text class='shrink min-w-auto'>{t('filter_apply')}</Text>
								</ShadButton>
							</View>
						</View>
					</If>
					<If when={info.value}>
						<View class='block space-y-2' web={{element: 'section'}}>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{t('step_sample')}</Text>
							</ShadLabel>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{t('sample_hint')}
							</Text>
							<If when={info.value.sample.length === 0}>
								<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
									{t('sample_empty')}
								</Text>
							</If>
							<Each of={each(info.value.sample)} key={(record, index) => index}>
								{(record, index) => (
									<Scroll
										keyboardShouldPersistTaps='handled'
										class='font-mono max-h-48 rounded-md border border-border bg-muted/40 text-xs whitespace-nowrap'
										contentClass='block p-3'
										testID='knowledge-source-sample'
									>
										<Text>{JSON.stringify(record(), null, 2)}</Text>
									</Scroll>
								)}
							</Each>
						</View>
						<View class='block space-y-3' web={{element: 'section'}}>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{t('step_fields')}</Text>
							</ShadLabel>
							<View class='grid gap-3 sm:grid-cols-2'>
								<ShadFormField class='space-y-1'>
									<ShadLabel class='text-xs text-muted-foreground font-normal'>
										<Text class='shrink min-w-auto'>{t('vector')}</Text>
									</ShadLabel>
									<ShadSelect
										modelValue={view.value.vector_name ?? DEFAULT_VECTOR}
										onUpdateModelValue={($event: any) => {
											pickVector(String($event));
										}}
									>
										<ShadSelectTrigger testID='knowledge-source-vector'>
											<ShadSelectValue />
										</ShadSelectTrigger>
										<ShadSelectContent>
											<Each of={each(info.value.vectors)} key={vector => vector.name ?? DEFAULT_VECTOR}>
												{vector => (
													<ShadSelectItem value={vector().name ?? DEFAULT_VECTOR}>
														<Text>
															{vector().name ?? t('default_vector')}
															{vector().size ? ` · ${t('dimensions', {size: String(vector().size)})}` : ''}
														</Text>
													</ShadSelectItem>
												)}
											</Each>
										</ShadSelectContent>
									</ShadSelect>
								</ShadFormField>
								<If when={kind.value === 'pgvector'}>
									<ShadFormField class='space-y-1'>
										<ShadLabel class='text-xs text-muted-foreground font-normal'>
											<Text class='shrink min-w-auto'>{t('distance')}</Text>
										</ShadLabel>
										<ShadSelect
											modelValue={view.value.distance}
											onUpdateModelValue={($value: any) => {
												view.value.distance = $value;
											}}
										>
											<ShadSelectTrigger testID='knowledge-source-distance'>
												<ShadSelectValue />
											</ShadSelectTrigger>
											<ShadSelectContent>
												<Each of={each(DISTANCES)} key={distance => distance}>
													{distance => (
														<ShadSelectItem value={distance()}>
															<Text>{t(`distance_${distance()}`)}</Text>
														</ShadSelectItem>
													)}
												</Each>
											</ShadSelectContent>
										</ShadSelect>
									</ShadFormField>
								</If>
								<Each of={each(FIELDS)} key={field => field}>
									{field => (
										<ShadFormField class='space-y-1'>
											<ShadLabel class='text-xs text-muted-foreground font-normal'>
												<Text class='shrink min-w-auto'>{t(`field_${field()}`)}</Text>
											</ShadLabel>
											<ShadSelect
												modelValue={view.value.fields[field()] || NONE}
												onUpdateModelValue={($event: any) => {
													setField(field(), String($event));
												}}
											>
												<ShadSelectTrigger testID={`knowledge-source-field-${field()}`}>
													<ShadSelectValue />
												</ShadSelectTrigger>
												<ShadSelectContent>
													<If when={field() !== 'text'}>
														<ShadSelectItem value={NONE}>
															<Text>{t('field_none')}</Text>
														</ShadSelectItem>
													</If>
													<Each of={each(info.value.fields)} key={path => path}>
														{path => (
															<ShadSelectItem value={path()}>
																<Text>{path()}</Text>
															</ShadSelectItem>
														)}
													</Each>
												</ShadSelectContent>
											</ShadSelect>
										</ShadFormField>
									)}
								</Each>
							</View>
						</View>
						<View class='block space-y-2' web={{element: 'section'}}>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{t('step_model')}</Text>
							</ShadLabel>
							<DefaultModelPicker
								modelValue={embeddingModel.value}
								onUpdateModelValue={($value: any) => {
									embeddingModel.value = $value;
								}}
								endpoint={adminModelsPath}
								selectedModelEndpoint={adminModelsPath}
								valueMode='uuid'
								placeholder={t('model_none')}
								params={{type: 'embedding'}}
							/>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{vectorSize.value ? t('model_hint_size', {size: String(vectorSize.value)}) : t('model_hint')}
							</Text>
							<ShadInput
								class='w-32'
								modelValue={dimensions.value}
								onUpdateModelValue={($value: any) => {
									dimensions.value = $value === '' ? '' : Number($value);
								}}
								type='number'
								min='1'
								max='4000'
								accessibilityLabel={t('dimensions_placeholder')}
								placeholder={t('dimensions_placeholder')}
								testID='knowledge-source-dimensions'
							/>
						</View>
						<View class='block space-y-2' web={{element: 'section'}}>
							<ShadFormField class='space-y-2'>
								<ShadLabel>
									<Text class='shrink min-w-auto'>{t('step_access')}</Text>
								</ShadLabel>
								<ShadSelect
									modelValue={view.value.access === null ? EVERYONE : PER_RECORD}
									onUpdateModelValue={($event: any) => {
										setAccessMode(String($event));
									}}
								>
									<ShadSelectTrigger testID='knowledge-source-access'>
										<ShadSelectValue />
									</ShadSelectTrigger>
									<ShadSelectContent>
										<ShadSelectItem value={EVERYONE}>
											<Text>{t('access_everyone')}</Text>
										</ShadSelectItem>
										<ShadSelectItem value={PER_RECORD}>
											<Text>{t('access_per_record')}</Text>
										</ShadSelectItem>
									</ShadSelectContent>
								</ShadSelect>
							</ShadFormField>
							<If
								when={view.value.access !== null}
								else={
									<View
										class='flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground'
										testID='knowledge-source-access-note'
										web={{element: 'p'}}
									>
										<Info class='mt-px h-3.5 w-3.5 shrink-0' />
										<Text class='shrink min-w-auto'>{t('access_note')}</Text>
									</View>
								}
							>
								<ShadFormField class='space-y-1.5'>
									<ShadLabel class='block text-xs text-muted-foreground font-normal'>
										<Text class='shrink min-w-auto'>{t('access_field')}</Text>
									</ShadLabel>
									<ShadSelect
										modelValue={view.value.access}
										onUpdateModelValue={($value: any) => {
											view.value.access = $value;
										}}
									>
										<ShadSelectTrigger testID='knowledge-source-access-field'>
											<ShadSelectValue />
										</ShadSelectTrigger>
										<ShadSelectContent>
											<Each of={each(accessFields.value)} key={path => path}>
												{path => (
													<ShadSelectItem value={path()}>
														<Text>{path()}</Text>
													</ShadSelectItem>
												)}
											</Each>
										</ShadSelectContent>
									</ShadSelect>
									<ShadFormFieldDescription>
										<Text>{t('access_hint')}</Text>
									</ShadFormFieldDescription>
								</ShadFormField>
							</If>
						</View>
					</If>
				</View>
			}
		>
			<View class='shrink min-w-auto grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[max-content_1fr]' testID='knowledge-source-readonly' classList={props.classList}>
				<Text class='shrink text-muted-foreground'>{t('step_connection')}</Text>
				<Text class='shrink'>{connectionName.value}</Text>
				<Text class='shrink text-muted-foreground'>{t('step_collection')}</Text>
				<Text class='shrink font-mono'>{view.value.collection}</Text>
				<Text class='shrink text-muted-foreground'>{t('vector')}</Text>
				<Text class='shrink font-mono'>{view.value.vector_name ?? t('default_vector')}</Text>
				<Each of={each(FIELDS)} key={field => field}>
					{field => (
						<>
							<Text class='shrink text-muted-foreground'>{t(`field_${field()}`)}</Text>
							<Text class='shrink font-mono'>{view.value.fields[field()] || t('field_none')}</Text>
						</>
					)}
				</Each>
				<Text class='shrink text-muted-foreground'>{t('step_filter')}</Text>
				<View class='shrink block font-mono'>
					<If when={view.value.filter.length === 0}>
						<Text>{'–'}</Text>
					</If>
					<Each of={each(view.value.filter)} key={(condition, index) => index}>
						{(condition, index) => (
							<Text class='block'>
								{condition().field}
								{' = '}
								{JSON.stringify(condition().value)}
							</Text>
						)}
					</Each>
				</View>
				<Text class='shrink text-muted-foreground'>{t('step_access')}</Text>
				<Text class='shrink'>{view.value.access === null ? t('access_everyone') : `${t('access_per_record')} (${view.value.access})`}</Text>
			</View>
		</If>
	);
}
