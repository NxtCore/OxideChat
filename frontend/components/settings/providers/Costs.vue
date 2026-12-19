<template>
	<SettingsProvidersSection :title="t('setup.costs_title')" :description="t('reported_cost_hint')">
		<div role="radiogroup" class="grid gap-3 sm:grid-cols-2">
			<SettingsProvidersChoice
				v-for="unit in REPORTED_COST_UNITS"
				:key="unit"
				:selected="setup.form.reportedUnit === unit"
				:title="t(`reported_cost_${unit}`)"
				:description="t(`setup.costs_${unit}`)"
				:data-testid="`provider-reported-cost-unit-${unit}`"
				@select="setup.form.reportedUnit = unit"
			/>
		</div>

		<div v-if="setup.form.reportedUnit !== 'off'" class="grid gap-4 sm:grid-cols-2">
			<div v-if="setup.form.reportedUnit === 'currency'" class="space-y-1.5">
				<ShadLabel for="provider-reported-cost-currency">{{ t('reported_cost_currency_code') }}</ShadLabel>
				<ShadSelect v-model="setup.form.reportedCurrency">
					<ShadSelectTrigger id="provider-reported-cost-currency" class="w-full" data-testid="provider-reported-cost-currency">
						<ShadSelectValue />
					</ShadSelectTrigger>
					<ShadSelectContent>
						<ShadSelectItem v-for="code in setup.currencyOptions" :key="code" :value="code">{{ code }}</ShadSelectItem>
					</ShadSelectContent>
				</ShadSelect>
				<p class="text-xs text-muted-foreground" data-testid="provider-reported-cost-rate">
					{{
						setup.selectedRate
							? store.getTranslation('settings.providers.reported_cost_rate', {currency: setup.selectedRate.currency, rate: setup.selectedRate.usd_per_unit, date: setup.selectedRate.rate_date})
							: t('reported_cost_no_rate')
					}}
				</p>
			</div>
			<div v-if="setup.form.reportedUnit === 'credits'" class="space-y-1.5">
				<ShadLabel for="reported-cost-credit">{{ t('reported_cost_usd_per_credit') }}</ShadLabel>
				<ShadInput id="reported-cost-credit" v-model="setup.form.reportedCredit" type="number" min="0" step="any" data-testid="provider-reported-cost-credit" />
			</div>
			<div class="space-y-1.5">
				<ShadLabel for="reported-cost-source">{{ t('reported_cost_source') }}</ShadLabel>
				<ShadInput id="reported-cost-source" v-model="setup.form.reportedSource" type="text" class="font-mono" :placeholder="t('reported_cost_source_placeholder')" data-testid="provider-reported-cost-source" />
				<p class="text-xs text-muted-foreground">{{ t('reported_cost_source_hint') }}</p>
			</div>
			<div class="space-y-1.5">
				<ShadLabel for="reported-cost-scale">{{ t('reported_cost_scale') }}</ShadLabel>
				<ShadInput id="reported-cost-scale" v-model="setup.form.reportedScale" type="number" min="0" step="any" placeholder="1" data-testid="provider-reported-cost-scale" />
				<p class="text-xs text-muted-foreground">{{ t('reported_cost_scale_hint') }}</p>
			</div>
		</div>
	</SettingsProvidersSection>

	<SettingsProvidersSection v-if="setup.pricingRegions.length" :title="t('pricing_region')" :description="t('pricing_region_hint')">
		<div class="space-y-1.5 sm:max-w-xs">
			<ShadLabel for="provider-pricing-region">{{ t('pricing_region') }}</ShadLabel>
			<ShadSelect v-model="setup.form.region">
				<ShadSelectTrigger id="provider-pricing-region" class="w-full" data-testid="provider-pricing-region">
					<ShadSelectValue />
				</ShadSelectTrigger>
				<ShadSelectContent>
					<ShadSelectItem v-for="region in ['global', ...setup.pricingRegions]" :key="region" :value="region" :data-testid="`provider-pricing-region-${region}`">{{ t(`region_${region}`) }}</ShadSelectItem>
				</ShadSelectContent>
			</ShadSelect>
			<p v-if="setup.vendor === 'anthropic'" class="text-xs text-muted-foreground" data-testid="provider-pricing-region-per-request">{{ t('pricing_region_per_request') }}</p>
		</div>
	</SettingsProvidersSection>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import {REPORTED_COST_UNITS, type ProviderSetup} from '~/composables/useProviderSetup';

defineProps<{setup: ProviderSetup}>();
const store = useMainStore();
const t = (key: string) => store.getTranslation(`settings.providers.${key}`);
</script>
