import {formatCurrency} from './format';
import type {ProviderBillingOverview} from '../../frontend/types/providers';

type Translate = (key: string, params?: Record<string, string | number>) => string;

function decimal(value: string | number | null | undefined): number {
	const parsed = Number(value ?? 0);
	return Number.isFinite(parsed) ? parsed : 0;
}

export function billingStatusKey(billing: ProviderBillingOverview): string {
	if ((billing.status === 'UPSTREAM_ERROR' || billing.status === 'UNAUTHORIZED') && billing.upstream) return 'settings.providers.billing.failed';
	if (billing.status === 'AVAILABLE' && billing.upstream) return 'settings.providers.billing.provider_reported';
	if (billing.status === 'UNSUPPORTED') return 'settings.providers.billing.unsupported';
	if (billing.status === 'NOT_CONFIGURED' || billing.status === 'UNAUTHORIZED') return 'settings.providers.billing.setup_required';
	return 'settings.providers.billing.failed';
}

/** What the provider reports: credits left or spend this month; empty when it reports nothing. */
export function upstreamSummary(billing: ProviderBillingOverview, t: Translate): string {
	const metric = billing.upstream;
	if (!metric) return '';
	if (metric.metric_kind === 'CREDIT_BALANCE')
		return t('settings.providers.billing.credits_remaining', {amount: formatCurrency(metric.remaining_amount, metric.currency)});
	return t('settings.providers.billing.spent_month', {amount: formatCurrency(metric.spent_amount, metric.currency)});
}

export function upstreamDetail(billing: ProviderBillingOverview, t: Translate): string {
	const metric = billing.upstream;
	if (!metric || metric.limit_amount == null) return '';
	if (metric.metric_kind === 'KEY_LIMIT') return t('settings.providers.billing.key_limit', {amount: formatCurrency(metric.limit_amount, metric.currency)});
	if (metric.metric_kind !== 'SPEND_THRESHOLD') return '';
	if (decimal(metric.spent_amount) > decimal(metric.limit_amount)) {
		return t('settings.providers.billing.over_threshold', {amount: formatCurrency(decimal(metric.spent_amount) - decimal(metric.limit_amount), metric.currency)});
	}
	return t('settings.providers.billing.remaining_threshold', {
		amount: formatCurrency(metric.remaining_amount, metric.currency),
		threshold: formatCurrency(metric.limit_amount, metric.currency),
	});
}

/** How much of the provider's limit is spent, 0 to 100; 0 without a limit. */
export function billingProgress(billing: ProviderBillingOverview): number {
	const metric = billing.upstream;
	const limit = decimal(metric?.limit_amount);
	if (!metric || limit <= 0) return 0;
	return Math.min(100, Math.max(0, (decimal(metric.spent_amount) / limit) * 100));
}
