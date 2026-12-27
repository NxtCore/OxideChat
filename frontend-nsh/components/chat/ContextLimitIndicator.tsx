import {View, Text} from 'nsh';
import {cx} from '../../lib/utils';
import {HtmlButton, Svg, svgClass} from '../../ui/html';
import {ShadTooltip, ShadTooltipTrigger, ShadTooltipContent} from '../../ui';
import {useModelStore} from '../../stores/modelStore';
import {useMainStore} from '../../stores';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatContextLimitIndicator(props: ComponentProps) {
	const modelStore = useModelStore();
	const store = useMainStore();
	const circumference = 2 * Math.PI * 15.5;

	const contextLimit = computed(() => {
		return modelStore.selectedModel?.context_length || 128000;
	});

	const percentage = computed(() => {
		return modelStore.contextPercentage;
	});

	const displayPercentage = computed(() => {
		return Math.round(percentage.value);
	});

	const strokeOffset = computed(() => {
		return circumference - (percentage.value / 100) * circumference;
	});

	const showNumber = computed(() => percentage.value >= 50);

	const isNearLimit = computed(() => {
		return percentage.value > 80;
	});

	const colorClass = computed(() => {
		if (percentage.value > 90) return 'text-destructive';
		if (percentage.value > 75) return 'text-warning';
		return 'text-primary';
	});

	function formatTokens(tokens: number): string {
		if (tokens >= 1000000) return `${(tokens / 1000000).toFixed(1)}M`;
		if (tokens >= 1000) return `${(tokens / 1000).toFixed(0)}K`;
		return tokens.toString();
	}

	return (
		<ShadTooltip>
			<ShadTooltipTrigger asChild>
				<HtmlButton
					class='inline-flex h-8 items-center gap-1 rounded-md px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
					type='button'
					testID='context-indicator'
					accessibilityLabel={store.getTranslation('chat.context_indicator.percent_used', {percent: displayPercentage.value})}
				>
					<Svg
						class='h-5 w-5 -rotate-90'
						accessibilityElementsHidden
						markup={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><circle cx="18" cy="18" r="15.5" fill="none" stroke="currentColor" stroke-width="4"${svgClass('text-muted-foreground/20')}></circle><circle cx="18" cy="18" r="15.5" fill="none" stroke="currentColor" stroke-width="4" stroke-dasharray="${`${circumference} ${circumference}`}" stroke-dashoffset="${strokeOffset.value}" stroke-linecap="round"${svgClass('transition-all duration-300')}${svgClass(colorClass.value)}></circle></svg>`}
					/>
					<If when={showNumber.value}>
						<Text class={cx('shrink min-w-auto text-[10px] font-medium tabular-nums', colorClass.value)} testID='context-indicator-percent'>
							{displayPercentage.value}
							{'%'}
						</Text>
					</If>
				</HtmlButton>
			</ShadTooltipTrigger>
			<ShadTooltipContent side='bottom'>
				<View class='block space-y-1 text-xs'>
					<Text class='font-medium' web={{element: 'p'}}>
						{store.getTranslation('chat.context_indicator.usage')}
					</Text>
					<Text web={{element: 'p'}}>{store.getTranslation('chat.context_indicator.percent_used', {percent: displayPercentage.value})}</Text>
					<Text class='text-muted-foreground' web={{element: 'p'}}>
						{formatTokens(modelStore.contextTokens)}
						{' / '}
						{formatTokens(contextLimit.value)} {store.getTranslation('chat.context_indicator.tokens')}
					</Text>
					<If when={isNearLimit.value}>
						<Text class='text-warning' web={{element: 'p'}}>
							{store.getTranslation('chat.context_indicator.approaching_limit')}
						</Text>
					</If>
				</View>
			</ShadTooltipContent>
		</ShadTooltip>
	);
}
