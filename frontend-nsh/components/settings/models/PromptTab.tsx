import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import {dom} from '../../../lib/dom';
import {HtmlButton} from '../../../ui/html';
import {ShadLabel, ShadTextarea} from '../../../ui';
import {useMainStore} from '../../../stores';
import {ref, nextTick} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsModelsPromptTab(
	props: {
		form: Record<string, any>;
		titleKey?: string;
		descriptionKey?: string;
	} & ComponentProps
) {
	const store = useMainStore();
	const systemPromptTextareaRef = ref<HTMLTextAreaElement | null>(null);

	const systemPromptVariables = [
		{token: '{{user_name}}', descKey: 'settings.models.editor.var_user_name'},
		{token: '{{user_email}}', descKey: 'settings.models.editor.var_user_email'},
		{token: '{{date}}', descKey: 'settings.models.editor.var_date'},
		{token: '{{time}}', descKey: 'settings.models.editor.var_time'},
		{token: '{{datetime}}', descKey: 'settings.models.editor.var_datetime'},
		{token: '{{model_name}}', descKey: 'settings.models.editor.var_model_name'},
		{token: '{{model_id}}', descKey: 'settings.models.editor.var_model_id'},
	];

	function insertVariable(token: string) {
		const el = systemPromptTextareaRef.value;
		if (el) {
			const start = el.selectionStart ?? props.form.system_prompt.length;
			const end = el.selectionEnd ?? start;
			props.form.system_prompt = props.form.system_prompt.slice(0, start) + token + props.form.system_prompt.slice(end);
			nextTick(() => {
				el.focus();
				el.setSelectionRange(start + token.length, start + token.length);
			});
		} else {
			props.form.system_prompt = props.form.system_prompt + token;
		}
	}

	return (
		<View class='shrink min-w-auto block space-y-5' classList={props.classList}>
			<View class='block'>
				<Text class='text-base font-semibold text-foreground mb-1' role='header' accessibilityLevel={3}>
					{store.getTranslation(props.titleKey ?? 'settings.models.editor.core_prompt')}
				</Text>
				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
					{store.getTranslation(props.descriptionKey ?? 'settings.models.editor.core_prompt_desc')}
				</Text>
			</View>
			<View class='block space-y-1.5'>
				<View class='flex items-center justify-between'>
					<ShadLabel for='system-prompt'>
						<Text class='shrink min-w-auto'>{store.getTranslation('settings.models.editor.system_prompt')}</Text>
					</ShadLabel>
					<Text class='shrink min-w-auto text-xs text-muted-foreground'>
						{props.form.system_prompt?.length || 0} {store.getTranslation('settings.models.editor.characters')}
					</Text>
				</View>
				<ShadTextarea
					class='font-mono text-sm'
					id='system-prompt'
					ref={(el: any) => {
						systemPromptTextareaRef.value = dom(el);
					}}
					modelValue={props.form.system_prompt}
					onUpdateModelValue={($value: any) => {
						props.form.system_prompt = $value;
					}}
					testID='system-prompt'
					placeholder={store.getTranslation('settings.models.editor.system_prompt_placeholder')}
					rows='12'
				/>
				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
					{store.getTranslation('settings.models.editor.system_prompt_hint')}
				</Text>
				<View class='block rounded-lg border border-border bg-muted/30 p-3 space-y-2.5'>
					<Text class='text-xs font-semibold text-foreground' web={{element: 'p'}}>
						{store.getTranslation('settings.models.editor.variables_panel_title')}
					</Text>
					<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('settings.models.editor.variables_panel_desc')}
					</Text>
					<View class='flex flex-wrap gap-2'>
						<Each of={each(systemPromptVariables)} key={v => v.token}>
							{v => (
								<HtmlButton
									class='shrink min-w-auto group flex items-start gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-left cursor-pointer hover:border-primary/50 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors'
									type='button'
									onClick={() => {
										insertVariable(v().token);
									}}
								>
									<Text class='shrink min-w-auto font-mono text-xs text-primary whitespace-nowrap'>{v().token}</Text>
									<Text class='shrink min-w-auto text-xs text-muted-foreground leading-tight'>{store.getTranslation(v().descKey)}</Text>
								</HtmlButton>
							)}
						</Each>
					</View>
				</View>
			</View>
		</View>
	);
}
