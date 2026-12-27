import {View, Text} from 'nsh';
import {useModel} from '../../lib/vue';
import {Markup} from '../../ui/html';
import {ShadTabs, ShadTabsList, ShadTabsTrigger, ShadTextarea} from '../../ui';
import {useMainStore} from '../../stores';
import {useMarkdown} from '../../composables/useMarkdown';
import {ref, readonly} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function SettingsMarkdownField(
	props: {
		id?: string;
		placeholder?: string;
		maxlength?: number;
		readonly?: boolean;
	} & ComponentProps
) {
	const value = useModel<string | null>(props, 'modelValue', {default: ''});

	const store = useMainStore();
	const {renderComplete} = useMarkdown();
	const t = (key: string) => store.getTranslation(`settings.models.editor.${key}`);

	const tab = ref('write');

	return (
		<ShadTabs
			class='space-y-1.5'
			modelValue={tab.value}
			onUpdateModelValue={($value: any) => {
				tab.value = $value;
			}}
		>
			<ShadTabsList class='h-8'>
				<ShadTabsTrigger class='h-7 px-3 text-xs' value='write'>
					<Text class='shrink min-w-auto'>{t('description_tab_write')}</Text>
				</ShadTabsTrigger>
				<ShadTabsTrigger class='h-7 px-3 text-xs' value='preview' testID='markdown-preview-tab'>
					<Text class='shrink min-w-auto'>{t('description_tab_preview')}</Text>
				</ShadTabsTrigger>
			</ShadTabsList>
			<If
				when={tab.value === 'write'}
				else={
					<View class='block min-h-[7.5rem] rounded-md border border-input px-3 py-2' testID='markdown-preview'>
						<If
							when={value.value?.trim()}
							else={
								<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
									{t('description_empty_preview')}
								</Text>
							}
						>
							<Markup class='prose prose-sm dark:prose-invert max-w-none' html={renderComplete(value.value ?? '')} />
						</If>
					</View>
				}
			>
				<ShadTextarea
					id={props.id}
					modelValue={value.value}
					onUpdateModelValue={($value: any) => {
						value.value = $value;
					}}
					placeholder={props.placeholder}
					maxlength={props.maxlength}
					readonly={readonly}
					rows='5'
				/>
			</If>
			<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
				{t('description_markdown_hint')}
			</Text>
		</ShadTabs>
	);
}
