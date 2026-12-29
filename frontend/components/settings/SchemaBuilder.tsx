import {View, Text} from 'nsh';
import {useModel, each} from '../../lib/vue';
import {HtmlLabel, HtmlInput} from '../../ui/html';
import {ShadButton, ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem} from '../../ui';
import {ref, watch, computed} from '../../lib/vue';
import {Plus, X, GripVertical, Settings2, Code} from '../../lib/icons';
import {ShadTabs as Tabs, ShadTabsList as TabsList, ShadTabsTrigger as TabsTrigger, ShadTabsContent as TabsContent} from '../../ui';
import {ShadInput as Input} from '../../ui';
import {ShadTextarea as Textarea} from '../../ui';
import {ShadLabel as Label} from '../../ui';
import {useMainStore} from '../../stores';
import type {ComponentProps} from '../../lib/vue';

interface PropertyDef {
	name: string;
	type: string;
	description: string;
	default: string;
	required: boolean;
	secret: boolean;
	enumString: string;
}

export default function SettingsSchemaBuilder(
	props: {
		isSettings?: boolean;
	} & ComponentProps
) {
	const store = useMainStore();

	const modelValue = useModel<string>(props, 'modelValue', {default: ''});
	const activeMode = ref('visual');
	const jsonCode = ref('');

	const properties = ref<PropertyDef[]>([]);

	const defaultPlaceholder = computed(() =>
		props.isSettings
			? '{"type": "object", "properties": {"api_key": {"type": "string", "secret": true}}}'
			: '{"type": "object", "properties": {"query": {"type": "string"}}}'
	);

	function parseSchema(json: string): PropertyDef[] {
		try {
			const schema = JSON.parse(json || '{}');
			if (!schema.properties) return [];

			const required = schema.required || [];
			return Object.entries(schema.properties).map(([name, propSchema]: [string, any]) => ({
				name,
				type: propSchema.type || 'string',
				description: propSchema.description || '',
				default: propSchema.default !== undefined ? String(propSchema.default) : '',
				required: required.includes(name),
				secret: propSchema.secret || false,
				enumString: propSchema.enum ? propSchema.enum.join(', ') : '',
			}));
		} catch {
			return [];
		}
	}

	function buildSchema(): string {
		if (properties.value.length === 0) {
			return JSON.stringify({type: 'object', properties: {}}, null, 2);
		}

		const schema: any = {
			type: 'object',
			properties: {},
		};

		const required: string[] = [];

		for (const prop of properties.value) {
			if (!prop.name) continue;

			const propSchema: any = {
				type: prop.type || 'string',
			};

			if (prop.description) propSchema.description = prop.description;

			if (prop.default) {
				if (prop.type === 'number' || prop.type === 'integer') {
					propSchema.default = Number(prop.default);
				} else if (prop.type === 'boolean') {
					propSchema.default = prop.default === 'true';
				} else {
					propSchema.default = prop.default;
				}
			}

			if (prop.enumString) {
				propSchema.enum = prop.enumString
					.split(',')
					.map(s => s.trim())
					.filter(Boolean);
			}

			if (props.isSettings && prop.secret) {
				propSchema.secret = true;
			}

			if (prop.required) {
				required.push(prop.name);
			}

			schema.properties[prop.name] = propSchema;
		}

		if (required.length > 0) {
			schema.required = required;
		}

		return JSON.stringify(schema, null, 2);
	}

	function addProperty() {
		properties.value.push({
			name: '',
			type: 'string',
			description: '',
			default: '',
			required: false,
			secret: false,
			enumString: '',
		});
	}

	function removeProperty(index: number) {
		properties.value.splice(index, 1);
	}

	function syncFromJson() {
		properties.value = parseSchema(jsonCode.value);
	}

	watch(
		modelValue,
		val => {
			if (val && val !== jsonCode.value) {
				jsonCode.value = val;
				properties.value = parseSchema(val);
			}
		},
		{immediate: true}
	);

	watch(
		properties,
		() => {
			if (activeMode.value === 'visual') {
				const json = buildSchema();
				jsonCode.value = json;
				modelValue.value = json;
			}
		},
		{deep: true}
	);

	watch(jsonCode, val => {
		if (activeMode.value === 'code') {
			modelValue.value = val;
		}
	});

	watch(activeMode, newMode => {
		if (newMode === 'visual') {
			properties.value = parseSchema(jsonCode.value);
		} else {
			jsonCode.value = buildSchema();
		}
	});

	return (
		<View class='shrink min-w-auto block space-y-4'>
			<Tabs
				modelValue={activeMode.value}
				onUpdateModelValue={($value: any) => {
					activeMode.value = $value;
				}}
			>
				<TabsList class='grid w-full grid-cols-2'>
					<TabsTrigger value='visual'>
						<Settings2 class='h-4 w-4 mr-2' />
						<Text>{store.getTranslation('settings.schema_builder.visual')}</Text>
					</TabsTrigger>
					<TabsTrigger value='code'>
						<Code class='h-4 w-4 mr-2' />
						<Text>{store.getTranslation('settings.schema_builder.code')}</Text>
					</TabsTrigger>
				</TabsList>
				<TabsContent class='space-y-3 pt-2' value='visual'>
					<Each of={each(properties.value)} key={(prop, index) => index}>
						{(prop, index) => (
							<View class='block border border-border rounded-lg p-3 space-y-3'>
								<View class='flex items-center justify-between'>
									<View class='shrink min-w-auto flex items-center gap-2'>
										<GripVertical class='h-4 w-4 text-muted-foreground cursor-move' />
										<Input
											class='w-40 h-8 text-sm'
											modelValue={prop().name}
											onUpdateModelValue={($value: any) => {
												prop().name = $value;
											}}
											placeholder='property_name'
										/>
									</View>
									<ShadButton
										variant='ghost'
										size='sm'
										onClick={() => {
											removeProperty(index());
										}}
									>
										<X class='h-4 w-4 text-muted-foreground' />
									</ShadButton>
								</View>
								<View class='grid grid-cols-2 gap-3'>
									<View class='shrink block space-y-1'>
										<Label class='text-xs'>
											<Text>{store.getTranslation('settings.schema_builder.type')}</Text>
										</Label>
										<ShadSelect
											modelValue={prop().type}
											onUpdateModelValue={($value: any) => {
												prop().type = $value;
											}}
										>
											<ShadSelectTrigger class='h-8'>
												<ShadSelectValue />
											</ShadSelectTrigger>
											<ShadSelectContent>
												<ShadSelectItem value='string'>
													<Text>{store.getTranslation('settings.schema_builder.type_string')}</Text>
												</ShadSelectItem>
												<ShadSelectItem value='number'>
													<Text>{store.getTranslation('settings.schema_builder.type_number')}</Text>
												</ShadSelectItem>
												<ShadSelectItem value='integer'>
													<Text>{store.getTranslation('settings.schema_builder.type_integer')}</Text>
												</ShadSelectItem>
												<ShadSelectItem value='boolean'>
													<Text>{store.getTranslation('settings.schema_builder.type_boolean')}</Text>
												</ShadSelectItem>
												<ShadSelectItem value='array'>
													<Text>{store.getTranslation('settings.schema_builder.type_array')}</Text>
												</ShadSelectItem>
												<ShadSelectItem value='object'>
													<Text>{store.getTranslation('settings.schema_builder.type_object')}</Text>
												</ShadSelectItem>
											</ShadSelectContent>
										</ShadSelect>
									</View>
									<View class='shrink block space-y-1'>
										<Label class='text-xs'>
											<Text>{store.getTranslation('settings.schema_builder.default')}</Text>
										</Label>
										<Input
											class='h-8 text-sm'
											modelValue={prop().default}
											onUpdateModelValue={($value: any) => {
												prop().default = $value;
											}}
											placeholder={store.getTranslation('settings.schema_builder.default_placeholder')}
										/>
									</View>
								</View>
								<View class='block space-y-1'>
									<Label class='text-xs'>
										<Text>{store.getTranslation('settings.schema_builder.description')}</Text>
									</Label>
									<Input
										class='h-8 text-sm'
										modelValue={prop().description}
										onUpdateModelValue={($value: any) => {
											prop().description = $value;
										}}
										placeholder={store.getTranslation('settings.schema_builder.description_placeholder')}
									/>
								</View>
								<View class='block space-y-1'>
									<Label class='text-xs'>
										<Text>{store.getTranslation('settings.schema_builder.options')}</Text>
									</Label>
									<Input
										class='h-8 text-sm'
										modelValue={prop().enumString}
										onUpdateModelValue={($value: any) => {
											prop().enumString = $value;
										}}
										placeholder={store.getTranslation('settings.schema_builder.options_placeholder')}
									/>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.schema_builder.options_hint')}
									</Text>
								</View>
								<View class='flex items-center gap-4'>
									<HtmlLabel class='shrink min-w-auto flex items-center gap-2 text-sm'>
										<HtmlInput
											class='shrink min-w-auto rounded border-border'
											type='checkbox'
											modelValue={prop().required}
											onUpdateModelValue={($value: any) => {
												prop().required = $value;
											}}
										/>
										<Text class='shrink min-w-auto'>{store.getTranslation('settings.schema_builder.required')}</Text>
									</HtmlLabel>
									<If when={props.isSettings}>
										<HtmlLabel class='shrink min-w-auto flex items-center gap-2 text-sm'>
											<HtmlInput
												class='shrink min-w-auto rounded border-border'
												type='checkbox'
												modelValue={prop().secret}
												onUpdateModelValue={($value: any) => {
													prop().secret = $value;
												}}
											/>
											<Text class='shrink min-w-auto'>{store.getTranslation('settings.schema_builder.secret')}</Text>
										</HtmlLabel>
									</If>
								</View>
							</View>
						)}
					</Each>
					<ShadButton class='w-full gap-2' variant='outline' size='sm' onClick={addProperty}>
						<Plus class='h-4 w-4' />
						<Text class='shrink min-w-auto'>{store.getTranslation('settings.schema_builder.add_property')}</Text>
					</ShadButton>
				</TabsContent>
				<TabsContent class='pt-2' value='code'>
					<Textarea
						class='font-mono text-sm'
						modelValue={jsonCode.value}
						onUpdateModelValue={($value: any) => {
							jsonCode.value = $value;
						}}
						placeholder={defaultPlaceholder.value}
						rows='8'
						onBlur={syncFromJson}
					/>
					<Text class='text-xs text-muted-foreground mt-1' web={{element: 'p'}}>
						{store.getTranslation('settings.schema_builder.json_format')}
					</Text>
				</TabsContent>
			</Tabs>
		</View>
	);
}
