import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import SettingsProvidersSection from './Section';
import SettingsProvidersChoice from './Choice';
import {ShadLabel, ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem, ShadInput} from '../../../ui';
import {useMainStore} from '../../../stores';
import {REPORTED_COST_UNITS, type ProviderSetup} from '../../../composables/useProviderSetup';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsProvidersCosts(props: {setup: ProviderSetup} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`settings.providers.${key}`);

	return (
		<>
			<SettingsProvidersSection classList={props.classList} title={t('setup.costs_title')} description={t('reported_cost_hint')}>
				<View class='grid gap-3 sm:grid-cols-2' role='radiogroup'>
					<Each of={each(REPORTED_COST_UNITS)} key={unit => unit}>
						{unit => (
							<SettingsProvidersChoice
								selected={props.setup.form.reportedUnit === unit()}
								title={t(`reported_cost_${unit()}`)}
								description={t(`setup.costs_${unit()}`)}
								testID={`provider-reported-cost-unit-${unit()}`}
								onSelect={() => {
									props.setup.form.reportedUnit = unit();
								}}
							/>
						)}
					</Each>
				</View>
				<If when={props.setup.form.reportedUnit !== 'off'}>
					<View class='grid gap-4 sm:grid-cols-2'>
						<If when={props.setup.form.reportedUnit === 'currency'}>
							<View class='shrink block space-y-1.5'>
								<ShadLabel for='provider-reported-cost-currency'>
									<Text class='shrink min-w-auto'>{t('reported_cost_currency_code')}</Text>
								</ShadLabel>
								<ShadSelect
									modelValue={props.setup.form.reportedCurrency}
									onUpdateModelValue={($value: any) => {
										props.setup.form.reportedCurrency = $value;
									}}
								>
									<ShadSelectTrigger class='w-full' id='provider-reported-cost-currency' testID='provider-reported-cost-currency'>
										<ShadSelectValue />
									</ShadSelectTrigger>
									<ShadSelectContent>
										<Each of={each(props.setup.currencyOptions)} key={code => code}>
											{code => (
												<ShadSelectItem value={code()}>
													<Text>{code()}</Text>
												</ShadSelectItem>
											)}
										</Each>
									</ShadSelectContent>
								</ShadSelect>
								<Text class='text-xs text-muted-foreground' testID='provider-reported-cost-rate' web={{element: 'p'}}>
									{props.setup.selectedRate
										? store.getTranslation('settings.providers.reported_cost_rate', {
												currency: props.setup.selectedRate.currency,
												rate: props.setup.selectedRate.usd_per_unit,
												date: props.setup.selectedRate.rate_date,
											})
										: t('reported_cost_no_rate')}
								</Text>
							</View>
						</If>
						<If when={props.setup.form.reportedUnit === 'credits'}>
							<View class='shrink block space-y-1.5'>
								<ShadLabel for='reported-cost-credit'>
									<Text class='shrink min-w-auto'>{t('reported_cost_usd_per_credit')}</Text>
								</ShadLabel>
								<ShadInput
									id='reported-cost-credit'
									modelValue={props.setup.form.reportedCredit}
									onUpdateModelValue={($value: any) => {
										props.setup.form.reportedCredit = $value;
									}}
									type='number'
									min='0'
									step='any'
									testID='provider-reported-cost-credit'
								/>
							</View>
						</If>
						<View class='shrink block space-y-1.5'>
							<ShadLabel for='reported-cost-source'>
								<Text class='shrink min-w-auto'>{t('reported_cost_source')}</Text>
							</ShadLabel>
							<ShadInput
								class='font-mono'
								id='reported-cost-source'
								modelValue={props.setup.form.reportedSource}
								onUpdateModelValue={($value: any) => {
									props.setup.form.reportedSource = $value;
								}}
								type='text'
								placeholder={t('reported_cost_source_placeholder')}
								testID='provider-reported-cost-source'
							/>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{t('reported_cost_source_hint')}
							</Text>
						</View>
						<View class='shrink block space-y-1.5'>
							<ShadLabel for='reported-cost-scale'>
								<Text class='shrink min-w-auto'>{t('reported_cost_scale')}</Text>
							</ShadLabel>
							<ShadInput
								id='reported-cost-scale'
								modelValue={props.setup.form.reportedScale}
								onUpdateModelValue={($value: any) => {
									props.setup.form.reportedScale = $value;
								}}
								type='number'
								min='0'
								step='any'
								placeholder='1'
								testID='provider-reported-cost-scale'
							/>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{t('reported_cost_scale_hint')}
							</Text>
						</View>
					</View>
				</If>
			</SettingsProvidersSection>
			<If when={props.setup.pricingRegions.length}>
				<SettingsProvidersSection title={t('pricing_region')} description={t('pricing_region_hint')}>
					<View class='block space-y-1.5 sm:max-w-xs'>
						<ShadLabel for='provider-pricing-region'>
							<Text class='shrink min-w-auto'>{t('pricing_region')}</Text>
						</ShadLabel>
						<ShadSelect
							modelValue={props.setup.form.region}
							onUpdateModelValue={($value: any) => {
								props.setup.form.region = $value;
							}}
						>
							<ShadSelectTrigger class='w-full' id='provider-pricing-region' testID='provider-pricing-region'>
								<ShadSelectValue />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<Each of={each(['global', ...props.setup.pricingRegions])} key={region => region}>
									{region => (
										<ShadSelectItem value={region()} testID={`provider-pricing-region-${region()}`}>
											<Text>{t(`region_${region()}`)}</Text>
										</ShadSelectItem>
									)}
								</Each>
							</ShadSelectContent>
						</ShadSelect>
						<If when={props.setup.vendor === 'anthropic'}>
							<Text class='text-xs text-muted-foreground' testID='provider-pricing-region-per-request' web={{element: 'p'}}>
								{t('pricing_region_per_request')}
							</Text>
						</If>
					</View>
				</SettingsProvidersSection>
			</If>
		</>
	);
}
