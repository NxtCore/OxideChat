import {cx} from '../../lib/utils';
import {Text} from 'nsh';
import {each} from '../../lib/vue';
import {HtmlDiv} from '../../ui/html';
import {ShadTooltip, ShadTooltipTrigger, ShadTooltipContent} from '../../ui';
import {Clock, Gauge, Layers} from '../../lib/icons';
import {useMainStore} from '../../stores';
import type {PriceSheet} from '../../../frontend/types/generated/PriceSheet';
import type {PriceSummary} from '../../../frontend/types/generated/PriceSummary';
import {computed} from '../../lib/vue';
import {describeSheet, describeSummary, hasSpecialRates} from '../../../frontend/utils/pricing';
import type {ComponentProps} from '../../lib/vue';

export default function PricingSpecialRates(
	props: {
		summary: PriceSummary | null | undefined;
		sheet?: PriceSheet | null;
	} & ComponentProps
) {
	const store = useMainStore();
	const translate = (key: string, args?: Record<string, string | number>) => store.getTranslation(key, args);

	const lines = computed(() => {
		if (!props.summary) return [];
		return props.sheet ? describeSheet(props.sheet, translate) : describeSummary(props.summary, translate);
	});

	return (
		<If when={hasSpecialRates(props.summary)}>
			<ShadTooltip>
				<ShadTooltipTrigger asChild>
					<HtmlDiv
						class='inline-flex items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-primary'
						accessibilityLabel={lines.value.join('. ')}
						testID='pricing-special-rates'
					>
						<If when={props.summary!.context_tiers.length > 0}>
							<Layers class='h-3 w-3' />
						</If>
						<If when={props.summary!.service_tiers.length > 0}>
							<Gauge class='h-3 w-3' />
						</If>
						<If when={props.summary!.windows > 0}>
							<Clock class='h-3 w-3' />
						</If>
					</HtmlDiv>
				</ShadTooltipTrigger>
				<ShadTooltipContent class='max-w-sm'>
					<Text class='mb-1 text-xs font-medium' web={{element: 'p'}}>
						{store.getTranslation('pricing.special_rates')}
					</Text>
					<Each of={each(lines.value)} key={(line, index) => index}>
						{(line, index) => (
							<Text class={cx('whitespace-pre text-xs')} web={{element: 'p'}}>
								{line()}
							</Text>
						)}
					</Each>
				</ShadTooltipContent>
			</ShadTooltip>
		</If>
	);
}
