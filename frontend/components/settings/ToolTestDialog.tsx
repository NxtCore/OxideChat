import {View, Text} from 'nsh';
import {useModel, each, Dynamic} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlDetails, HtmlSummary, WideScroll} from '../../ui/html';
import {ShadButton} from '../../ui';
import {ref, computed, watch} from '../../lib/vue';
import {Play, Loader2, CheckCircle, XCircle} from '../../lib/icons';
import {
	ShadDialog as Dialog,
	ShadDialogContent as DialogContent,
	ShadDialogDescription as DialogDescription,
	ShadDialogFooter as DialogFooter,
	ShadDialogHeader as DialogHeader,
	ShadDialogTitle as DialogTitle,
} from '../../ui';
import {ShadTabs as Tabs, ShadTabsList as TabsList, ShadTabsTrigger as TabsTrigger, ShadTabsContent as TabsContent} from '../../ui';
import {ShadInput as Input} from '../../ui';
import {ShadTextarea as Textarea} from '../../ui';
import {ShadLabel as Label} from '../../ui';
import {ShadSwitch as Switch} from '../../ui';
import {ShadSelect, ShadSelectContent, ShadSelectItem, ShadSelectTrigger, ShadSelectValue} from '../../ui';
import {useMainStore} from '../../stores';
import type {Tool} from '../../../legacy/types/tools';
import {testTool} from '../../composables/api/tools';
import type {ComponentProps} from '../../lib/vue';

interface SchemaProperty {
	name: string;
	type?: string;
	description?: string;
	required: boolean;
	default?: any;
	enum?: string[];
}

interface TestResult {
	success: boolean;
	output?: any;
	error?: string;
	execution_ms: number;
}

export default function SettingsToolTestDialog(
	props: {
		tool: Tool | null;
	} & ComponentProps
) {
	const store = useMainStore();

	const open = useModel<boolean>(props, 'open', {default: false});
	const activeTab = ref('form');
	const testing = ref(false);
	const testResult = ref<TestResult | null>(null);
	const formInputs = ref<Record<string, any>>({});
	const jsonInput = ref('{}');
	const selectedFunctionIdx = ref(0);

	const hasMultipleFunctions = computed(() => {
		return (props.tool?.functions?.length ?? 0) > 1;
	});

	const selectedFunction = computed(() => {
		if (!props.tool?.functions?.length) return null;
		return props.tool.functions[selectedFunctionIdx.value] || props.tool.functions[0];
	});

	const activeInputSchema = computed(() => {
		if (selectedFunction.value) {
			return selectedFunction.value.input_schema;
		}
		return props.tool?.input_schema;
	});

	const schemaProperties = computed<SchemaProperty[]>(() => {
		const schema = activeInputSchema.value;
		if (!schema?.properties) return [];

		const required = schema.required || [];

		return Object.entries(schema.properties).map(([name, propSchema]: [string, any]) => ({
			name,
			type: propSchema.type,
			description: propSchema.description,
			required: required.includes(name),
			default: propSchema.default,
			enum: propSchema.enum,
		}));
	});

	watch(
		formInputs,
		inputs => {
			if (activeTab.value === 'form') {
				const cleaned: Record<string, any> = {};
				for (const [key, value] of Object.entries(inputs)) {
					if (value !== undefined && value !== '' && value !== null) {
						const prop = schemaProperties.value.find(p => p.name === key);
						if (prop?.type === 'array' && typeof value === 'string') {
							cleaned[key] = value
								.split(',')
								.map(s => s.trim())
								.filter(Boolean);
						} else if (prop?.type === 'object' && typeof value === 'string') {
							try {
								cleaned[key] = JSON.parse(value);
							} catch {
								cleaned[key] = value;
							}
						} else {
							cleaned[key] = value;
						}
					}
				}
				jsonInput.value = JSON.stringify(cleaned, null, 2);
			}
		},
		{deep: true}
	);

	watch(activeTab, newTab => {
		if (newTab === 'form') {
			try {
				const parsed = JSON.parse(jsonInput.value);
				for (const prop of schemaProperties.value) {
					if (parsed[prop.name] !== undefined) {
						if (prop.type === 'array' && Array.isArray(parsed[prop.name])) {
							formInputs.value[prop.name] = parsed[prop.name].join(', ');
						} else if (prop.type === 'object' && typeof parsed[prop.name] === 'object') {
							formInputs.value[prop.name] = JSON.stringify(parsed[prop.name]);
						} else {
							formInputs.value[prop.name] = parsed[prop.name];
						}
					}
				}
			} catch {}
		}
	});

	watch(
		() => props.tool,
		tool => {
			testResult.value = null;
			formInputs.value = {};
			jsonInput.value = '{}';
			selectedFunctionIdx.value = 0;

			const schema = tool?.functions?.length ? tool.functions[0]?.input_schema : tool?.input_schema;
			if (schema?.properties) {
				for (const [name, propSchema] of Object.entries(schema.properties) as [string, any][]) {
					if (propSchema.default !== undefined) {
						formInputs.value[name] = propSchema.default;
					}
				}
			}
		},
		{immediate: true}
	);

	watch(selectedFunctionIdx, () => {
		formInputs.value = {};
		jsonInput.value = '{}';

		const schema = activeInputSchema.value;
		if (schema?.properties) {
			for (const [name, propSchema] of Object.entries(schema.properties) as [string, any][]) {
				if (propSchema.default !== undefined) {
					formInputs.value[name] = propSchema.default;
				}
			}
		}
	});

	async function runTest() {
		if (!props.tool) return;

		testing.value = true;
		testResult.value = null;

		try {
			let input: any;
			try {
				input = JSON.parse(jsonInput.value);
			} catch {
				testResult.value = {
					success: false,
					error: 'Invalid JSON input',
					execution_ms: 0,
				};
				return;
			}

			const body: {input: any; function_name?: string} = {input};

			if (selectedFunction.value) {
				body.function_name = selectedFunction.value.name;
			}

			const result = await testTool<TestResult>(props.tool.id, body);

			testResult.value = result;
		} catch (e: any) {
			testResult.value = {
				success: false,
				error: e.message || store.getTranslation('settings.tool_test.request_failed'),
				execution_ms: 0,
			};
		} finally {
			testing.value = false;
		}
	}

	return (
		<Dialog
			open={open.value}
			onUpdateOpen={($value: any) => {
				open.value = $value;
			}}
		>
			<DialogContent class={cx('sm:max-w-[600px] max-h-[80vh] flex flex-col')}>
				<DialogHeader>
					<DialogTitle class='flex items-center gap-3'>
						<Play class='h-5 w-5 text-primary' />
						<Text>
							{store.getTranslation('settings.tool_test.test')} {props.tool?.display_name || props.tool?.name}
						</Text>
					</DialogTitle>
					<DialogDescription>
						<Text>{store.getTranslation('settings.tool_test.description')}</Text>
					</DialogDescription>
				</DialogHeader>
				<If when={hasMultipleFunctions.value}>
					<View class='block mb-4'>
						<Label class='text-sm font-medium mb-2'>
							<Text>{store.getTranslation('settings.tool_test.select_function')}</Text>
						</Label>
						<ShadSelect
							modelValue={selectedFunctionIdx.value}
							onUpdateModelValue={($value: any) => {
								selectedFunctionIdx.value = $value;
							}}
						>
							<ShadSelectTrigger>
								<ShadSelectValue placeholder={store.getTranslation('settings.tool_test.select_placeholder')} />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<Each of={each(props.tool?.functions)} key={(fn, idx) => fn.id}>
									{(fn, idx) => (
										<ShadSelectItem value={idx()}>
											<Text>
												{fn().name}{' '}
												<If when={fn().description}>
													<>
														<View class='h-0 w-2' />
														<Text class='text-muted-foreground text-xs'>
															{'- '}
															{fn().description}
														</Text>
													</>
												</If>
											</Text>
										</ShadSelectItem>
									)}
								</Each>
							</ShadSelectContent>
						</ShadSelect>
					</View>
				</If>
				<Tabs
					class='flex-1 min-h-0 flex flex-col'
					modelValue={activeTab.value}
					onUpdateModelValue={($value: any) => {
						activeTab.value = $value;
					}}
				>
					<TabsList class='grid w-full grid-cols-2'>
						<TabsTrigger value='form'>
							<Text>{store.getTranslation('settings.tool_test.form')}</Text>
						</TabsTrigger>
						<TabsTrigger value='json'>
							<Text>JSON</Text>
						</TabsTrigger>
					</TabsList>
					<TabsContent class={cx('flex-1 overflow-y-auto space-y-4 py-4')} value='form'>
						<If when={schemaProperties.value.length === 0}>
							<Text class='text-sm text-muted-foreground text-center py-8'>{store.getTranslation('settings.tool_test.no_parameters')}</Text>
						</If>
						<Each of={each(schemaProperties.value)} key={prop => prop.name}>
							{prop => (
								<View class='block space-y-2'>
									<View class='flex items-center gap-2'>
										<Label class='text-sm font-medium' for={`input-${prop().name}`}>
											<Text>{prop().name}</Text>
											<If when={prop().required}>
												<Text class='text-destructive'>{'*'}</Text>
											</If>
										</Label>
										<If when={prop().type}>
											<Text class='shrink min-w-auto text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded'>{prop().type}</Text>
										</If>
									</View>
									<If when={prop().description}>
										<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
											{prop().description}
										</Text>
									</If>
									<If
										when={prop().enum}
										else={
											<If
												when={prop().type === 'boolean'}
												else={
													<If
														when={prop().type === 'number' || prop().type === 'integer'}
														else={
															<If
																when={prop().type === 'array'}
																else={
																	<If
																		when={prop().type === 'object'}
																		else={
																			<Input
																				id={`input-${prop().name}`}
																				modelValue={formInputs.value[prop().name]}
																				onUpdateModelValue={($value: any) => {
																					formInputs.value[prop().name] = $value;
																				}}
																				type='text'
																				placeholder={prop().default ?? ''}
																			/>
																		}
																	>
																		<Textarea
																			class='font-mono text-sm'
																			id={`input-${prop().name}`}
																			modelValue={formInputs.value[prop().name]}
																			onUpdateModelValue={($value: any) => {
																				formInputs.value[prop().name] = $value;
																			}}
																			placeholder={prop().default ? JSON.stringify(prop().default) : '{}'}
																			rows='3'
																		/>
																	</If>
																}
															>
																<View class='block space-y-1'>
																	<Input
																		id={`input-${prop().name}`}
																		modelValue={formInputs.value[prop().name]}
																		onUpdateModelValue={($value: any) => {
																			formInputs.value[prop().name] = $value;
																		}}
																		type='text'
																		placeholder={store.getTranslation('settings.tool_test.array_placeholder')}
																	/>
																	<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
																		{store.getTranslation('settings.tool_test.array_hint')}
																	</Text>
																</View>
															</If>
														}
													>
														<Input
															id={`input-${prop().name}`}
															modelValue={formInputs.value[prop().name]}
															onUpdateModelValue={($value: any) => {
																formInputs.value[prop().name] = $value === '' ? '' : Number($value);
															}}
															type='number'
															step={prop().type === 'integer' ? 1 : 0.1}
															placeholder={prop().default?.toString() ?? ''}
														/>
													</If>
												}
											>
												<View class='flex items-center gap-2'>
													<Switch
														id={`input-${prop().name}`}
														checked={formInputs.value[prop().name]}
														onUpdateChecked={($value: any) => {
															formInputs.value[prop().name] = $value;
														}}
													/>
													<Label class='text-sm' for={`input-${prop().name}`}>
														<Text>
															{store.getTranslation(
																formInputs.value[prop().name] ? 'settings.tool_test.value_true' : 'settings.tool_test.value_false'
															)}
														</Text>
													</Label>
												</View>
											</If>
										}
									>
										<ShadSelect
											modelValue={formInputs.value[prop().name]}
											onUpdateModelValue={($value: any) => {
												formInputs.value[prop().name] = $value;
											}}
										>
											<ShadSelectTrigger id={`input-${prop().name}`}>
												<ShadSelectValue placeholder={prop().default ?? store.getTranslation('settings.tool_test.select_placeholder')} />
											</ShadSelectTrigger>
											<ShadSelectContent>
												<Each of={each(prop().enum)} key={option => option}>
													{option => (
														<ShadSelectItem value={option()}>
															<Text>{option()}</Text>
														</ShadSelectItem>
													)}
												</Each>
											</ShadSelectContent>
										</ShadSelect>
									</If>
								</View>
							)}
						</Each>
					</TabsContent>
					<TabsContent class={cx('flex-1 overflow-y-auto py-4')} value='json'>
						<Textarea
							class='font-mono text-sm h-full'
							modelValue={jsonInput.value}
							onUpdateModelValue={($value: any) => {
								jsonInput.value = $value;
							}}
							placeholder={'{}'}
							rows='10'
						/>
					</TabsContent>
				</Tabs>
				<If when={testResult.value}>
					<View class='block border-t border-border pt-4 space-y-2'>
						<View class='flex items-center gap-2'>
							<Dynamic
								class={cx('h-4 w-4', testResult.value.success ? 'text-success' : 'text-destructive')}
								is={testResult.value.success ? CheckCircle : XCircle}
							/>
							<Text class={cx('shrink min-w-auto text-sm font-medium', testResult.value.success ? 'text-success' : 'text-destructive')}>
								{testResult.value.success ? store.getTranslation('settings.tool_test.success') : store.getTranslation('settings.tool_test.failed')}
							</Text>
							<Text class='shrink min-w-auto text-xs text-muted-foreground'>{testResult.value.execution_ms}ms</Text>
						</View>
						<If when={testResult.value.error}>
							<Text class='text-sm text-destructive bg-destructive/10 p-2 rounded'>{testResult.value.error}</Text>
						</If>
						<If when={testResult.value.output}>
							<HtmlDetails class='text-sm'>
								<HtmlSummary class='cursor-pointer text-muted-foreground hover:text-foreground'>
									<Text>{store.getTranslation('settings.tool_test.view_output')}</Text>
								</HtmlSummary>
								<WideScroll class='font-mono whitespace-pre h-[200px] mt-2 bg-muted rounded text-xs' contentClass='block p-2'>
									<Text>{JSON.stringify(testResult.value.output, null, 2)}</Text>
								</WideScroll>
							</HtmlDetails>
						</If>
					</View>
				</If>
				<DialogFooter>
					<ShadButton
						variant='outline'
						onClick={() => {
							open.value = false;
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation('common.close')}</Text>
					</ShadButton>
					<ShadButton onClick={runTest} disabled={testing.value}>
						<If when={testing.value} else={<Play class='h-4 w-4' />}>
							<Loader2 class='h-4 w-4 animate-spin' />
						</If>
						<Text class='shrink min-w-auto'>{store.getTranslation('settings.tool_test.run_test')}</Text>
					</ShadButton>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
