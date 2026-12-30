import {View, Text} from 'nsh';
import SettingsProvidersSection from './Section';
import SettingsProvidersChoice from './Choice';
import SettingsProviderModelsEditor from '../ProviderModelsEditor';
import {ListChecks, RefreshCw} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {ProviderSetup} from '../../../composables/useProviderSetup';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsProvidersModels(props: {setup: ProviderSetup} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`settings.providers.${key}`);

	return (
		<SettingsProvidersSection classList={props.classList} title={t('setup.models_title')} description={t('setup.models_description')}>
			<View class='grid gap-3 sm:grid-cols-2' role='radiogroup'>
				<SettingsProvidersChoice
					selected={!props.setup.form.fixedModels}
					icon={RefreshCw}
					title={t('setup.models_discover')}
					description={t('setup.models_discover_hint')}
					testID='provider-models-discover'
					onSelect={() => {
						props.setup.form.fixedModels = false;
					}}
				/>
				<SettingsProvidersChoice
					selected={props.setup.form.fixedModels}
					icon={ListChecks}
					title={t('models_fixed')}
					description={t('models_fixed_hint')}
					testID='provider-models-fixed'
					onSelect={() => {
						props.setup.form.fixedModels = true;
					}}
				/>
			</View>
			<If
				when={props.setup.form.fixedModels}
				else={
					<If when={props.setup.testResult?.success && props.setup.testResult.endpoint_checked}>
						<Text class='text-sm text-muted-foreground' testID='provider-models-found' web={{element: 'p'}}>
							{store.getTranslation('settings.providers.test_success', {count: props.setup.testResult.models_found})}
						</Text>
					</If>
				}
			>
				<SettingsProviderModelsEditor
					modelValue={props.setup.form.models}
					onUpdateModelValue={($value: any) => {
						props.setup.form.models = $value;
					}}
				/>
			</If>
		</SettingsProvidersSection>
	);
}
