import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import SettingsProvidersSection from './Section';
import SettingsProvidersChoice from './Choice';
import SettingsProvidersVendorPicker from './VendorPicker';
import {ShadLabel, ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem, ShadInput} from '../../../ui';
import {KeyRound, ShieldCheck} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {CUSTOM_KINDS, type ProviderSetup} from '../../../composables/useProviderSetup';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsProvidersConnection(props: {setup: ProviderSetup} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`settings.providers.${key}`);

	return (
		<View class='shrink min-w-auto block space-y-5' classList={props.classList}>
			<If when={props.setup.cloud}>
				<SettingsProvidersSection
					title={t(`cloud.${props.setup.cloud.key}`)}
					description={t(`cloud.${props.setup.cloud.key}_hint`)}
					testID='provider-cloud-fields'
				>
					<View class='grid gap-4 sm:grid-cols-2'>
						<Each of={each(props.setup.cloud.fields)} key={field => field.key}>
							{field => (
								<View class='shrink block space-y-1.5'>
									<ShadLabel for={`provider-cloud-${field().key}`}>
										<Text class='shrink min-w-auto'>{t(`cloud.field_${field().key}`)}</Text>
									</ShadLabel>
									<If
										when={field().options}
										else={
											<ShadInput
												class='font-mono text-xs'
												id={`provider-cloud-${field().key}`}
												modelValue={props.setup.cloudValues[field().key]}
												onUpdateModelValue={($value: any) => {
													props.setup.cloudValues[field().key] = $value;
												}}
												type='text'
												placeholder={field().placeholder}
												testID={`provider-cloud-${field().key}`}
											/>
										}
									>
										<ShadSelect
											modelValue={props.setup.cloudValues[field().key]}
											onUpdateModelValue={($value: any) => {
												props.setup.cloudValues[field().key] = $value;
											}}
										>
											<ShadSelectTrigger class='w-full' id={`provider-cloud-${field().key}`} testID={`provider-cloud-${field().key}`}>
												<ShadSelectValue />
											</ShadSelectTrigger>
											<ShadSelectContent>
												<Each of={each(field().options)} key={option => option}>
													{option => (
														<ShadSelectItem value={option()}>
															<Text>{t(`cloud.${field().key}_${option()}`)}</Text>
														</ShadSelectItem>
													)}
												</Each>
											</ShadSelectContent>
										</ShadSelect>
									</If>
								</View>
							)}
						</Each>
					</View>
					<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
						{t('cloud.fields_hint')}
					</Text>
				</SettingsProvidersSection>
			</If>
			<SettingsProvidersSection title={t('setup.where_title')} description={props.setup.editableEndpoint ? t('setup.where_description') : undefined}>
				<View class='grid gap-4 sm:grid-cols-2'>
					<View class='shrink block space-y-1.5'>
						<ShadLabel for='provider-name'>
							<Text class='shrink min-w-auto'>{t('name')}</Text>
						</ShadLabel>
						<ShadInput
							id='provider-name'
							modelValue={props.setup.form.name}
							onUpdateModelValue={($value: any) => {
								props.setup.form.name = $value;
							}}
							type='text'
							placeholder={props.setup.hosted?.name}
						/>
						<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
							{t('setup.name_hint')}
						</Text>
					</View>
					<If
						when={props.setup.hosted?.regions}
						else={
							<If when={props.setup.editableEndpoint}>
								<View class='shrink block space-y-1.5'>
									<ShadLabel for='base-url'>
										<Text class='shrink min-w-auto'>{t('base_url')}</Text>
									</ShadLabel>
									<ShadInput
										class='font-mono text-xs'
										id='base-url'
										modelValue={props.setup.form.baseUrl}
										onUpdateModelValue={($value: any) => {
											props.setup.form.baseUrl = $value;
										}}
										type='text'
										placeholder='https://api.example.com'
									/>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{t('setup.base_url_hint')}
									</Text>
								</View>
							</If>
						}
					>
						<View class='shrink block space-y-1.5'>
							<ShadLabel for='provider-region'>
								<Text class='shrink min-w-auto'>{t('region')}</Text>
							</ShadLabel>
							<ShadSelect
								modelValue={props.setup.form.baseUrl}
								onUpdateModelValue={($value: any) => {
									props.setup.form.baseUrl = $value;
								}}
							>
								<ShadSelectTrigger class='w-full' id='provider-region' testID='provider-region'>
									<ShadSelectValue />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<Each of={each(props.setup.hosted.regions)} key={region => region.key}>
										{region => (
											<ShadSelectItem value={region().baseUrl}>
												<Text>{t(`region_${region().key}`)}</Text>
											</ShadSelectItem>
										)}
									</Each>
								</ShadSelectContent>
							</ShadSelect>
						</View>
					</If>
				</View>
				<If when={props.setup.editableEndpoint}>
					<View class='block space-y-1.5'>
						<ShadLabel for='provider-kind'>
							<Text class='shrink min-w-auto'>{t('kind')}</Text>
						</ShadLabel>
						<ShadSelect
							modelValue={props.setup.form.kind}
							onUpdateModelValue={($value: any) => {
								props.setup.form.kind = $value;
							}}
						>
							<ShadSelectTrigger class='w-full' id='provider-kind' testID='provider-kind'>
								<ShadSelectValue />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<Each of={each(CUSTOM_KINDS)} key={kind => kind}>
									{kind => (
										<ShadSelectItem value={kind()}>
											<Text>{t(`kind_${kind()}`)}</Text>
										</ShadSelectItem>
									)}
								</Each>
							</ShadSelectContent>
						</ShadSelect>
						<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
							{t('kind_hint')}
						</Text>
					</View>
				</If>
			</SettingsProvidersSection>
			<SettingsProvidersSection title={t('setup.auth_title')}>
				<If when={props.setup.editableEndpoint}>
					<View class='grid gap-3 sm:grid-cols-2' role='radiogroup'>
						<SettingsProvidersChoice
							selected={!props.setup.form.googleAuth && !props.setup.form.awsAuth}
							icon={KeyRound}
							title={t(props.setup.kind === 'BEDROCK' ? 'bedrock_api_key' : 'api_key')}
							description={t('setup.auth_key')}
							testID='provider-auth-key'
							onSelect={() => {
								props.setup.form.googleAuth = false;
								props.setup.form.awsAuth = false;
							}}
						/>
						<If
							when={props.setup.kind === 'BEDROCK'}
							else={
								<SettingsProvidersChoice
									selected={props.setup.form.googleAuth}
									icon={ShieldCheck}
									title={t('google_auth')}
									description={t('setup.auth_google')}
									testID='provider-google-auth'
									onSelect={() => {
										props.setup.form.googleAuth = true;
									}}
								/>
							}
						>
							<SettingsProvidersChoice
								selected={props.setup.form.awsAuth}
								icon={ShieldCheck}
								title={t('aws_keys')}
								description={t('setup.auth_aws')}
								testID='provider-aws-auth'
								onSelect={() => {
									props.setup.form.awsAuth = true;
								}}
							/>
						</If>
					</View>
				</If>
				<If
					when={props.setup.form.awsAuth}
					else={
						<If
							when={props.setup.form.googleAuth}
							else={
								<View class='block space-y-1.5'>
									<ShadLabel for='api-key'>
										<Text class='shrink min-w-auto'>{t('api_key')}</Text>
									</ShadLabel>
									<ShadInput
										id='api-key'
										modelValue={props.setup.form.apiKey}
										onUpdateModelValue={($value: any) => {
											props.setup.form.apiKey = $value;
										}}
										type='password'
										autocomplete='off'
										placeholder={
											props.setup.existing?.has_api_key
												? '••••••••'
												: props.setup.hosted?.keyFormat
													? `${props.setup.hosted.keyFormat}…`
													: t('api_key_placeholder')
										}
									/>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{t(
											props.setup.replacingAws
												? 'setup.bedrock_key_required'
												: props.setup.existing?.has_api_key
													? 'setup.api_key_keep'
													: 'api_key_hint'
										)}
									</Text>
								</View>
							}
						>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{t('google_auth_hint')}
							</Text>
						</If>
					}
				>
					<View class='block space-y-3' testID='provider-aws-fields'>
						<View class='grid gap-4 sm:grid-cols-3'>
							<View class='shrink block space-y-1.5'>
								<ShadLabel for='aws-region'>
									<Text class='shrink min-w-auto'>{t('aws_region')}</Text>
								</ShadLabel>
								<ShadInput
									class='font-mono text-xs'
									id='aws-region'
									modelValue={props.setup.form.awsRegion}
									onUpdateModelValue={($value: any) => {
										props.setup.form.awsRegion = $value;
									}}
									type='text'
									placeholder='eu-central-1'
									testID='provider-aws-region'
								/>
							</View>
							<View class='shrink block space-y-1.5'>
								<ShadLabel for='aws-key-id'>
									<Text class='shrink min-w-auto'>{t('aws_access_key_id')}</Text>
								</ShadLabel>
								<ShadInput
									class='font-mono text-xs'
									id='aws-key-id'
									modelValue={props.setup.form.awsKeyId}
									onUpdateModelValue={($value: any) => {
										props.setup.form.awsKeyId = $value;
									}}
									type='text'
									autocomplete='off'
									placeholder={props.setup.existing?.aws ? '••••••••' : 'AKIA…'}
									testID='provider-aws-key-id'
								/>
							</View>
							<View class='shrink block space-y-1.5'>
								<ShadLabel for='aws-secret'>
									<Text class='shrink min-w-auto'>{t('aws_secret_access_key')}</Text>
								</ShadLabel>
								<ShadInput
									id='aws-secret'
									modelValue={props.setup.form.awsSecret}
									onUpdateModelValue={($value: any) => {
										props.setup.form.awsSecret = $value;
									}}
									type='password'
									autocomplete='off'
									placeholder={props.setup.existing?.aws ? '••••••••' : ''}
									testID='provider-aws-secret'
								/>
							</View>
						</View>
						<If
							when={props.setup.existing?.aws}
							else={
								<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
									{t('aws_hint')}
								</Text>
							}
						>
							<Text class='text-xs text-muted-foreground' testID='provider-aws-stored' web={{element: 'p'}}>
								{store.getTranslation('settings.providers.aws_stored', {region: props.setup.existing.aws.region})}
							</Text>
						</If>
					</View>
				</If>
			</SettingsProvidersSection>
			<If when={props.setup.editableEndpoint}>
				<SettingsProvidersSection title={t('vendor')} description={t('vendor_hint')}>
					<SettingsProvidersVendorPicker setup={props.setup} />
				</SettingsProvidersSection>
			</If>
		</View>
	);
}
