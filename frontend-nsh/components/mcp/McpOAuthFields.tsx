import {View, Text} from 'nsh';
import {useModel} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlLabel, HtmlDetails, HtmlSummary} from '../../ui/html';
import {ShadSwitch, ShadInput} from '../../ui';
import {useMainStore} from '../../stores';
import type {McpOAuthForm} from '../../utils/mcp';
import type {ComponentProps} from '../../lib/vue';

export default function McpOAuthFields(props: ComponentProps) {
	const model = useModel<McpOAuthForm>(props, 'modelValue', {required: true});
	const store = useMainStore();

	return (
		<View class={cx('shrink min-w-auto block space-y-2 rounded-md border border-border p-2', props.class)} testID='mcp-oauth-fields'>
			<HtmlLabel class='flex items-center gap-2 text-sm text-foreground'>
				<ShadSwitch
					modelValue={model.value.enabled}
					onUpdateModelValue={($value: any) => {
						model.value.enabled = $value;
					}}
					testID='mcp-oauth-enabled'
				/>
				<Text class='shrink min-w-auto'>{store.getTranslation('mcp.oauth.enabled')}</Text>
			</HtmlLabel>
			<If when={model.value.enabled}>
				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
					{store.getTranslation('mcp.oauth.hint')}
				</Text>
				<HtmlDetails class='space-y-2' open={!!(model.value.clientId || model.value.scopes)}>
					<HtmlSummary class='cursor-pointer text-sm'>
						<Text>{store.getTranslation('mcp.accounts.advanced')}</Text>
					</HtmlSummary>
					<ShadInput
						class='h-9'
						modelValue={model.value.clientId}
						onUpdateModelValue={($value: any) => {
							model.value.clientId = $value;
						}}
						placeholder={store.getTranslation('mcp.oauth.client_id')}
						testID='mcp-oauth-client-id'
					/>
					<If when={model.value.clientId.trim()}>
						<ShadInput
							class='h-9'
							modelValue={model.value.clientSecret}
							onUpdateModelValue={($value: any) => {
								model.value.clientSecret = $value;
							}}
							type='password'
							placeholder={store.getTranslation('mcp.oauth.client_secret')}
						/>
					</If>
					<ShadInput
						class='h-9'
						modelValue={model.value.scopes}
						onUpdateModelValue={($value: any) => {
							model.value.scopes = $value;
						}}
						placeholder={store.getTranslation('mcp.oauth.scopes')}
					/>
				</HtmlDetails>
			</If>
		</View>
	);
}
