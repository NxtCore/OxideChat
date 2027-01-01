import {View, Text, Scroll} from 'nsh';
import {useEmit, useModel, each, Dynamic} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {DisabledArea, HtmlButton, WideScroll} from '../../../ui/html';
import {ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem, ShadButton} from '../../../ui';
import {Globe, Code, Server, Sparkles, Plus, Trash2, Loader2} from '../../../lib/icons';
import SchemaBuilder from '../SchemaBuilder';
import HeaderEditor from '../HeaderEditor';
import ConfigFileNotice from '../ConfigFileNotice';
import {useMainStore} from '../../../stores';
import type {Tool} from '../../../../legacy/types/tools';
import {
	ShadDialog as Dialog,
	ShadDialogContent as DialogContent,
	ShadDialogFooter as DialogFooter,
	ShadDialogHeader as DialogHeader,
	ShadDialogTitle as DialogTitle,
} from '../../../ui';
import {ShadTabs as Tabs, ShadTabsContent as TabsContent, ShadTabsList as TabsList, ShadTabsTrigger as TabsTrigger} from '../../../ui';
import {ShadInput as Input} from '../../../ui';
import {ShadTextarea as Textarea} from '../../../ui';
import {ShadLabel as Label} from '../../../ui';
import {ref, computed, reactive, watch} from '../../../lib/vue';
import {saveAdminTool, deleteAdminTool} from '../../../composables/api/tools';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsToolsEditDialog(
	props: {
		tool: Tool | null;
	} & ComponentProps
) {
	const emit = useEmit(props);

	const open = useModel<boolean>(props, 'open', {default: false});

	const store = useMainStore();

	const saving = ref(false);
	const activeFunctionIdx = ref(0);
	const activeTab = ref('general');

	const managed = computed(() => !!props.tool?.managed_by_config_file);
	const isBuiltinTool = computed(() => toolForm.source_kind === 'BUILTIN');

	const sourceKinds = [
		{value: 'BUILTIN', label: store.getTranslation('settings.tools.source_builtin'), icon: Sparkles, disabled: false},
		{value: 'HTTP', label: 'HTTP', icon: Globe, disabled: false},
		{value: 'WASM', label: 'WASM', icon: Code, disabled: true},
		{value: 'MCP', label: 'MCP', icon: Server, disabled: false},
	];

	function emptyFunction() {
		return {
			name: '',
			description: '',
			input_schema_json: JSON.stringify({type: 'object', properties: {}}, null, 2),
			entrypoint: '',
		};
	}

	const toolForm = reactive({
		name: '',
		display_name: '',
		description: '',
		source_kind: 'HTTP',
		functions: [] as {id?: string; name: string; description: string; input_schema_json: string; entrypoint: string}[],
		settings_schema_json: '',
		is_enabled: true,
		system_prompt: '',
	});

	const httpConfig = reactive({
		method: 'GET',
		url: '',
		headers_json: '{}',
		body_template: '',
	});

	const wasmConfig = reactive({
		blob_id: '',
		entrypoint: 'execute',
	});

	const mcpConfig = reactive({
		transport: 'sse',
		url: '',
		headers_json: '{}',
		tool_name: '',
	});

	function addfunction() {
		toolForm.functions.push(emptyFunction());
		activeFunctionIdx.value = toolForm.functions.length - 1;
	}

	function removeFunction(idx: number) {
		if (toolForm.functions.length <= 1) return;
		toolForm.functions.splice(idx, 1);
		if (activeFunctionIdx.value >= toolForm.functions.length) {
			activeFunctionIdx.value = Math.max(0, toolForm.functions.length - 1);
		}
	}

	function fillCreateForm() {
		Object.assign(toolForm, {
			name: '',
			display_name: '',
			description: '',
			source_kind: 'HTTP',
			functions: [{...emptyFunction(), name: 'default'}],
			settings_schema_json: '',
			is_enabled: true,
			system_prompt: '',
		});
		Object.assign(httpConfig, {method: 'GET', url: '', headers_json: '{}', body_template: ''});
	}

	function fillEditForm(tool: Tool) {
		const funcs =
			tool.functions?.length > 0
				? tool.functions.map(f => ({
						id: f.id,
						name: f.name,
						description: f.description || '',
						input_schema_json: JSON.stringify(f.input_schema, null, 2),
						entrypoint: f.entrypoint || '',
					}))
				: [{...emptyFunction(), name: tool.name, description: tool.description || '', input_schema_json: JSON.stringify(tool.input_schema, null, 2)}];

		Object.assign(toolForm, {
			name: tool.name,
			display_name: tool.display_name || '',
			description: tool.description || '',
			source_kind: tool.source_kind,
			functions: funcs,
			settings_schema_json: tool.settings_schema ? JSON.stringify(tool.settings_schema, null, 2) : '',
			is_enabled: tool.is_enabled,
			system_prompt: tool.system_prompt || '',
		});

		if (tool.source_kind === 'HTTP' && tool.source_config) {
			Object.assign(httpConfig, {
				method: tool.source_config.method || 'GET',
				url: tool.source_config.url || '',
				headers_json: JSON.stringify(tool.source_config.headers || {}, null, 2),
				body_template: tool.source_config.body_template || '',
			});
		}
		if (tool.source_kind === 'MCP' && tool.source_config) {
			Object.assign(mcpConfig, {
				transport: 'sse',
				url: tool.source_config.url || '',
				headers_json: JSON.stringify(tool.source_config.headers || {}, null, 2),
				tool_name: tool.source_config.tool_name || '',
			});
		}
	}

	watch(open, isOpen => {
		if (!isOpen) return;
		if (props.tool) fillEditForm(props.tool);
		else fillCreateForm();
		activeFunctionIdx.value = 0;
		activeTab.value = 'general';
	});

	function buildSourceConfig(): any {
		switch (toolForm.source_kind) {
			case 'HTTP':
				return {
					method: httpConfig.method,
					url: httpConfig.url,
					headers: JSON.parse(httpConfig.headers_json || '{}'),
					body_template: httpConfig.body_template || null,
				};
			case 'BUILTIN':
				return {builtin_id: props.tool?.source_config?.builtin_id || toolForm.name};
			case 'WASM':
				return {wasm_blob_id: wasmConfig.blob_id, entrypoint: wasmConfig.entrypoint || 'execute'};
			case 'MCP':
				return {
					transport: 'sse',
					url: mcpConfig.url,
					headers: JSON.parse(mcpConfig.headers_json || '{}'),
					tool_name: mcpConfig.tool_name,
				};
			default:
				return {};
		}
	}

	async function saveTool() {
		saving.value = true;
		try {
			const body = {
				name: toolForm.name,
				display_name: toolForm.display_name || null,
				description: toolForm.description || null,
				source_kind: toolForm.source_kind,
				source_config: buildSourceConfig(),
				functions: toolForm.functions.map(f => ({
					id: f.id,
					name: f.name || toolForm.name,
					description: f.description || null,
					input_schema: JSON.parse(f.input_schema_json || '{}'),
					entrypoint: f.entrypoint || null,
				})),
				settings_schema: toolForm.settings_schema_json ? JSON.parse(toolForm.settings_schema_json) : null,
				is_enabled: toolForm.is_enabled,
				system_prompt: toolForm.system_prompt?.trim() ? toolForm.system_prompt.trim() : null,
			};

			await saveAdminTool(props.tool?.id, body);

			store.toast(store.getTranslation('settings.tools.saved'), {type: 'success'});
			open.value = false;
			emit('saved');
		} catch (e: any) {
			store.toast(store.getTranslation('settings.tools.save_failed'), {type: 'error', description: e.message});
		} finally {
			saving.value = false;
		}
	}

	async function deleteTool() {
		if (!props.tool) return;
		saving.value = true;
		try {
			await deleteAdminTool(props.tool.id);
			store.toast(store.getTranslation('settings.tools.deleted'), {type: 'success'});
			open.value = false;
			emit('saved');
		} catch (e: any) {
			store.toast(store.getTranslation('settings.tools.delete_failed'), {type: 'error', description: e.message});
		} finally {
			saving.value = false;
		}
	}

	return (
		<Dialog
			open={open.value}
			onUpdateOpen={($value: any) => {
				open.value = $value;
			}}
		>
			<DialogContent class='sm:max-w-[550px]'>
				<DialogHeader>
					<DialogTitle>
						<Text>{props.tool ? store.getTranslation('settings.tools.edit') : store.getTranslation('settings.tools.create')}</Text>
					</DialogTitle>
				</DialogHeader>
				<If when={managed.value}>
					<ConfigFileNotice hint='tool' testID='tool-config-file' />
				</If>
				<Tabs
					class='w-full'
					modelValue={activeTab.value}
					onUpdateModelValue={($value: any) => {
						activeTab.value = $value;
					}}
				>
					<TabsList class={cx('grid w-full', isBuiltinTool.value ? 'grid-cols-2' : 'grid-cols-3')}>
						<TabsTrigger value='general'>
							<Text>{store.getTranslation('settings.tools.general')}</Text>
						</TabsTrigger>
						<TabsTrigger value='source'>
							<Text>{store.getTranslation('settings.tools.source')}</Text>
						</TabsTrigger>
						<If when={!isBuiltinTool.value}>
							<TabsTrigger value='functions'>
								<Text>{store.getTranslation('settings.tools.functions')}</Text>
							</TabsTrigger>
						</If>
					</TabsList>
					<Scroll keyboardShouldPersistTaps='handled' class={cx('mt-4 max-h-[50vh]')} contentClass='block pr-1'>
						<TabsContent class='space-y-4 mt-0' value='general'>
							<DisabledArea disabled={managed.value}>
								<View class='block space-y-2'>
									<Label for='tool-name'>
										<Text>{store.getTranslation('settings.tools.identifier')}</Text>
									</Label>
									<Input
										id='tool-name'
										modelValue={toolForm.name}
										onUpdateModelValue={($value: any) => {
											toolForm.name = $value;
										}}
										disabled={isBuiltinTool.value}
										placeholder={store.getTranslation('settings.tools.identifier_placeholder')}
									/>
								</View>
								<View class='block space-y-2'>
									<Label for='tool-display-name'>
										<Text>{store.getTranslation('settings.tools.display_name')}</Text>
									</Label>
									<Input
										id='tool-display-name'
										modelValue={toolForm.display_name}
										onUpdateModelValue={($value: any) => {
											toolForm.display_name = $value;
										}}
										placeholder={store.getTranslation('settings.tools.display_name_placeholder')}
									/>
								</View>
								<View class='block space-y-2'>
									<Label for='tool-description'>
										<Text>{store.getTranslation('settings.tools.description')}</Text>
									</Label>
									<Textarea
										id='tool-description'
										modelValue={toolForm.description}
										onUpdateModelValue={($value: any) => {
											toolForm.description = $value;
										}}
										placeholder={store.getTranslation('settings.tools.description_placeholder')}
										rows='2'
									/>
								</View>
							</DisabledArea>
						</TabsContent>
						<TabsContent class='space-y-4 mt-0' value='source'>
							<DisabledArea disabled={managed.value}>
								<View class='grid grid-cols-4 gap-2'>
									<Each of={each(sourceKinds)} key={kind => kind.value}>
										{kind => (
											<HtmlButton
												class={cx(
													'border-border shrink flex flex-col items-center justify-center gap-1.5 rounded-lg border p-2.5 transition-all',
													[
														toolForm.source_kind === kind().value ? 'border-primary bg-primary/5' : 'border-border',
														kind().disabled || isBuiltinTool.value || managed.value
															? 'opacity-50 cursor-not-allowed'
															: 'hover:border-border/80',
													]
												)}
												type='button'
												disabled={kind().disabled || isBuiltinTool.value}
												onClick={() => {
													!kind().disabled && (toolForm.source_kind = kind().value);
												}}
											>
												<Dynamic
													class={cx('h-4 w-4', toolForm.source_kind === kind().value ? 'text-primary' : 'text-muted-foreground')}
													is={kind().icon}
												/>
												<Text class='shrink text-xs font-medium'>{kind().label}</Text>
												<If when={kind().disabled}>
													<Text class='shrink text-[10px] text-muted-foreground'>{store.getTranslation('settings.tools.soon')}</Text>
												</If>
											</HtmlButton>
										)}
									</Each>
								</View>
								<If when={toolForm.source_kind === 'HTTP' && !managed.value}>
									<View class='block space-y-3 pt-2'>
										<View class='flex gap-2'>
											<View class='shrink block w-24'>
												<ShadSelect
													modelValue={httpConfig.method}
													onUpdateModelValue={($value: any) => {
														httpConfig.method = $value;
													}}
												>
													<ShadSelectTrigger>
														<ShadSelectValue />
													</ShadSelectTrigger>
													<ShadSelectContent>
														<ShadSelectItem value='GET'>
															<Text>GET</Text>
														</ShadSelectItem>
														<ShadSelectItem value='POST'>
															<Text>POST</Text>
														</ShadSelectItem>
														<ShadSelectItem value='PUT'>
															<Text>PUT</Text>
														</ShadSelectItem>
													</ShadSelectContent>
												</ShadSelect>
											</View>
											<Input
												class='flex-1'
												modelValue={httpConfig.url}
												onUpdateModelValue={($value: any) => {
													httpConfig.url = $value;
												}}
												placeholder={store.getTranslation('settings.tools.url_placeholder')}
											/>
										</View>
										<View class='block space-y-2'>
											<Label class='text-xs'>
												<Text>{store.getTranslation('settings.tools.headers')}</Text>
											</Label>
											<HeaderEditor
												modelValue={httpConfig.headers_json}
												onUpdateModelValue={($value: any) => {
													httpConfig.headers_json = $value;
												}}
											/>
										</View>
									</View>
								</If>
								<If when={toolForm.source_kind === 'MCP'}>
									<View class='block space-y-3 pt-2'>
										<ShadSelect
											modelValue={mcpConfig.transport}
											onUpdateModelValue={($value: any) => {
												mcpConfig.transport = $value;
											}}
										>
											<ShadSelectTrigger>
												<ShadSelectValue />
											</ShadSelectTrigger>
											<ShadSelectContent>
												<ShadSelectItem value='sse'>
													<Text>{store.getTranslation('settings.tools.sse')}</Text>
												</ShadSelectItem>
											</ShadSelectContent>
										</ShadSelect>
										<If when={mcpConfig.transport === 'sse'}>
											<Input
												modelValue={mcpConfig.url}
												onUpdateModelValue={($value: any) => {
													mcpConfig.url = $value;
												}}
												placeholder={store.getTranslation('settings.tools.url_placeholder')}
											/>
											<HeaderEditor
												modelValue={mcpConfig.headers_json}
												onUpdateModelValue={($value: any) => {
													mcpConfig.headers_json = $value;
												}}
											/>
										</If>
										<Input
											modelValue={mcpConfig.tool_name}
											onUpdateModelValue={($value: any) => {
												mcpConfig.tool_name = $value;
											}}
											placeholder={store.getTranslation('settings.tools.tool_name_placeholder')}
										/>
									</View>
								</If>
								<View class='block space-y-2 pt-2 border-t border-border'>
									<Label class='text-xs text-muted-foreground' for='tool-system-prompt'>
										<Text>{store.getTranslation('settings.tools.system_prompt')}</Text>
									</Label>
									<Textarea
										id='tool-system-prompt'
										modelValue={toolForm.system_prompt}
										onUpdateModelValue={($value: any) => {
											toolForm.system_prompt = $value;
										}}
										placeholder={store.getTranslation('settings.tools.system_prompt_placeholder')}
										rows='3'
									/>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.tools.system_prompt_hint')}
									</Text>
								</View>
								<If when={!isBuiltinTool.value && !managed.value}>
									<View class='block space-y-2 pt-2 border-t border-border'>
										<Label class='text-xs text-muted-foreground'>
											<Text>{store.getTranslation('settings.tools.settings_schema')}</Text>
										</Label>
										<SchemaBuilder
											modelValue={toolForm.settings_schema_json}
											onUpdateModelValue={($value: any) => {
												toolForm.settings_schema_json = $value;
											}}
											isSettings={true}
										/>
									</View>
								</If>
							</DisabledArea>
						</TabsContent>
						<If when={!isBuiltinTool.value}>
							<TabsContent class='space-y-4 mt-0' value='functions'>
								<View class='flex items-center justify-between'>
									<WideScroll class='shrink' contentClass='flex gap-1'>
										<Each of={each(toolForm.functions)} key={(func, idx) => idx}>
											{(func, idx) => (
												<HtmlButton
													class={cx(
														'shrink min-w-auto px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap',
														activeFunctionIdx.value === idx() ? 'bg-primary text-primary-foreground' : 'bg-muted hover:bg-muted/80'
													)}
													type='button'
													onClick={() => {
														activeFunctionIdx.value = idx();
													}}
												>
													<Text>{func().name || store.getTranslation('settings.tools.new')}</Text>
												</HtmlButton>
											)}
										</Each>
									</WideScroll>
									<If when={!managed.value}>
										<ShadButton variant='ghost' size='sm' onClick={addfunction} type='button'>
											<Plus class='h-3 w-3' />
										</ShadButton>
									</If>
								</View>
								<DisabledArea disabled={managed.value}>
									<If when={toolForm.functions[activeFunctionIdx.value]}>
										<View class='block space-y-3'>
											<View class='flex gap-2'>
												<View class='min-w-auto block flex-1 space-y-1'>
													<Label class='text-xs'>
														<Text>{store.getTranslation('settings.tools.name')}</Text>
													</Label>
													<Input
														modelValue={toolForm.functions[activeFunctionIdx.value].name}
														onUpdateModelValue={($value: any) => {
															toolForm.functions[activeFunctionIdx.value].name = $value;
														}}
														placeholder={store.getTranslation('settings.tools.function_name_placeholder')}
													/>
												</View>
												<View class='min-w-auto block flex-1 space-y-1'>
													<Label class='text-xs'>
														<Text>{store.getTranslation('settings.tools.entrypoint')}</Text>
													</Label>
													<Input
														modelValue={toolForm.functions[activeFunctionIdx.value].entrypoint}
														onUpdateModelValue={($value: any) => {
															toolForm.functions[activeFunctionIdx.value].entrypoint = $value;
														}}
														placeholder={store.getTranslation('settings.tools.optional')}
													/>
												</View>
											</View>
											<View class='block space-y-1'>
												<Label class='text-xs'>
													<Text>{store.getTranslation('settings.tools.description')}</Text>
												</Label>
												<Input
													modelValue={toolForm.functions[activeFunctionIdx.value].description}
													onUpdateModelValue={($value: any) => {
														toolForm.functions[activeFunctionIdx.value].description = $value;
													}}
													placeholder={store.getTranslation('settings.tools.function_description_placeholder')}
												/>
											</View>
											<View class='block space-y-1'>
												<Label class='text-xs'>
													<Text>{store.getTranslation('settings.tools.input_schema')}</Text>
												</Label>
												<SchemaBuilder
													modelValue={toolForm.functions[activeFunctionIdx.value].input_schema_json}
													onUpdateModelValue={($value: any) => {
														toolForm.functions[activeFunctionIdx.value].input_schema_json = $value;
													}}
												/>
											</View>
											<If when={toolForm.functions.length > 1 && !managed.value}>
												<View class='block pt-2'>
													<Text>
														<ShadButton
															class='text-destructive hover:text-destructive h-7 text-xs'
															variant='ghost'
															size='sm'
															onClick={() => {
																removeFunction(activeFunctionIdx.value);
															}}
															type='button'
														>
															<Trash2 class='h-3 w-3' />
															<Text class='shrink min-w-auto'>{store.getTranslation('settings.tools.remove')}</Text>
														</ShadButton>
													</Text>
												</View>
											</If>
										</View>
									</If>
								</DisabledArea>
							</TabsContent>
						</If>
					</Scroll>
				</Tabs>
				<DialogFooter class='gap-2 sm:gap-0 pt-2'>
					<If when={props.tool && !isBuiltinTool.value && !managed.value}>
						<ShadButton class='mr-auto' variant='destructive' size='sm' onClick={deleteTool} disabled={saving.value}>
							<Trash2 class='h-3 w-3' />
							<Text class='shrink min-w-auto'>{store.getTranslation('common.delete')}</Text>
						</ShadButton>
					</If>
					<View class='flex gap-2'>
						<ShadButton
							variant='outline'
							size='sm'
							onClick={() => {
								open.value = false;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation(managed.value ? 'common.close' : 'common.cancel')}</Text>
						</ShadButton>
						<If when={!managed.value}>
							<ShadButton size='sm' onClick={saveTool} disabled={saving.value}>
								<If when={saving.value}>
									<Loader2 class='h-3 w-3 animate-spin' />
								</If>
								<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
							</ShadButton>
						</If>
					</View>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
