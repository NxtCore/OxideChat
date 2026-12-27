import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import {HtmlLabel} from '../../../ui/html';
import {ShadSkeleton, ShadCheckbox, ShadLabel, ShadSwitch} from '../../../ui';
import {AlertTriangle} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {usePreferencesStore} from '../../../stores/preferencesStore';
import {computed, onMounted} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsPresetsToolsTab(
	props: {
		form: Record<string, any>;
		capabilities: string[] | null;
	} & ComponentProps
) {
	const store = useMainStore();
	const preferencesStore = usePreferencesStore();
	const t = (key: string) => store.getTranslation(`presets.editor.${key}`);

	const tools = computed(() => preferencesStore.userTools.filter(tool => tool.is_enabled || props.form.tool_ids.includes(tool.id)));
	const noToolCapability = computed(() => props.form.tool_ids.length > 0 && !!props.capabilities && !props.capabilities.includes('TOOLS'));

	onMounted(() => preferencesStore.ensureTools());

	function toggle(id: string, checked: boolean) {
		props.form.tool_ids = checked ? [...new Set([...props.form.tool_ids, id])] : props.form.tool_ids.filter((toolId: string) => toolId !== id);
	}

	return (
		<View class='shrink min-w-auto block space-y-5' classList={props.classList}>
			<View class='block'>
				<Text class='text-base font-semibold text-foreground mb-1' role='header' accessibilityLevel={3}>
					{t('tools_title')}
				</Text>
				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
					{t('tools_description')}
				</Text>
			</View>
			<If when={noToolCapability.value}>
				<View class='flex items-start gap-2 text-xs text-warning' web={{element: 'p'}}>
					<AlertTriangle class='mt-0.5 h-3.5 w-3.5 shrink-0' />
					<Text class='shrink min-w-auto'>{t('model_no_tools')}</Text>
				</View>
			</If>
			<If
				when={!preferencesStore.toolsLoaded}
				else={
					<If
						when={tools.value.length === 0}
						else={
							<View class='grid grid-cols-1 gap-2 sm:grid-cols-2'>
								<Each of={each(tools.value)} key={tool => tool.id}>
									{tool => (
										<HtmlLabel
											class='shrink flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-accent/30'
											testID='preset-tool'
										>
											<ShadCheckbox
												class='mt-0.5'
												modelValue={props.form.tool_ids.includes(tool().id)}
												onUpdateModelValue={checked => toggle(tool().id, Boolean(checked))}
											/>
											<View class='shrink block min-w-0'>
												<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
													{tool().display_name || tool().name}
												</Text>
												<If when={tool().description}>
													<Text class='line-clamp-2 text-xs text-muted-foreground' web={{element: 'p'}}>
														{tool().description}
													</Text>
												</If>
											</View>
										</HtmlLabel>
									)}
								</Each>
							</View>
						}
					>
						<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
							{t('tools_empty')}
						</Text>
					</If>
				}
			>
				<View class='grid grid-cols-1 gap-2 sm:grid-cols-2'>
					<Each of={each(4)} key={n => n}>
						{n => <ShadSkeleton class='h-16 w-full rounded-lg' />}
					</Each>
				</View>
			</If>
			<View class='flex items-center justify-between rounded-lg border border-border p-3'>
				<View class='shrink min-w-auto block space-y-0.5'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{t('tools_locked')}</Text>
					</ShadLabel>
					<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
						{t('tools_locked_description')}
					</Text>
				</View>
				<ShadSwitch
					modelValue={props.form.tools_locked}
					onUpdateModelValue={($value: any) => {
						props.form.tools_locked = $value;
					}}
					testID='preset-tools-locked'
				/>
			</View>
		</View>
	);
}
