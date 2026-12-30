import {View, Text} from 'nsh';
import {css} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {Svg, svgClass} from '../../ui/html';
import {ShadPopover, ShadPopoverTrigger, ShadButton, ShadPopoverContent} from '../../ui';
import {Gauge, TriangleAlert} from '../../lib/icons';
import {useModelStore} from '../../stores/modelStore';
import {useMainStore} from '../../stores';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatContextLimitIndicator(props: ComponentProps) {
	const modelStore = useModelStore();
	const store = useMainStore();
	const title = computed(() => store.getTranslation('chat.context_indicator.usage'));
	const limit = computed(() => modelStore.selectedModel?.context_length);
	const percent = computed(() => modelStore.contextPercentage);
	const displayed = computed(() => (percent.value > 0 && percent.value < 1 ? '<1' : Math.round(percent.value)));
	const nearLimit = computed(() => percent.value >= 80);
	const color = computed(() => (percent.value >= 90 ? 'text-destructive' : nearLimit.value ? 'text-warning' : 'text-primary'));
	const tokens = computed(() => {
		const language = store.base?.language;
		const used = modelStore.contextTokens.toLocaleString(language);
		const counts = limit.value ? `${used} / ${limit.value.toLocaleString(language)}` : used;
		return `${counts} ${store.getTranslation('chat.context_indicator.tokens')}`;
	});
	const label = computed(() => {
		const usage = limit.value ? store.getTranslation('chat.context_indicator.percent_used', {percent: displayed.value}) : title.value;
		return `${usage} · ${tokens.value}`;
	});

	return (
		<If when={limit.value || modelStore.contextTokens}>
			<ShadPopover>
				<ShadPopoverTrigger asChild>
					<ShadButton
						class='h-8 gap-1.5 rounded-full px-2 text-xs tabular-nums text-muted-foreground has-[>svg]:px-2'
						type='button'
						variant='ghost'
						size='sm'
						testID='context-indicator'
						accessibilityLabel={label.value}
						accessibilityHint={label.value}
					>
						<If when={limit.value} else={<Gauge accessibilityElementsHidden />}>
							<Svg
								class='size-4 -rotate-90'
								accessibilityElementsHidden
								markup={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="10" cy="10" r="8"${svgClass('text-muted-foreground/30')}></circle>${percent.value ? `<circle cx="10" cy="10" r="8" pathLength="100" stroke-dasharray="${`${percent.value} 100`}" stroke-linecap="round"${svgClass('motion-safe:transition-[stroke-dasharray]')}${svgClass(color.value)}></circle>` : ''}</svg>`}
							/>
						</If>
						<If when={limit.value}>
							<Text class={cx('shrink min-w-auto', nearLimit.value ? color.value : '')} testID='context-indicator-percent'>
								{displayed.value}
								{'%'}
							</Text>
						</If>
					</ShadButton>
				</ShadPopoverTrigger>
				<ShadPopoverContent
					class='w-64 max-w-[calc(100vw-1rem)] space-y-2.5 rounded-xl p-3 text-xs'
					side='top'
					collisionPadding={8}
					accessibilityLabel={title.value}
					testID='context-details'
				>
					<View class='flex items-center justify-between gap-2'>
						<Text class='shrink min-w-auto font-semibold'>{title.value}</Text>
						<If when={limit.value}>
							<Text class={cx('shrink min-w-auto font-medium tabular-nums', color.value)}>
								{displayed.value}
								{'%'}
							</Text>
						</If>
					</View>
					<If when={limit.value}>
						<View class='block h-1.5 overflow-hidden rounded-full bg-muted' accessibilityElementsHidden>
							<View class={cx('block h-full rounded-full bg-current', color.value)} style={css({width: `${percent.value}%`})} />
						</View>
					</If>
					<Text class='tabular-nums text-muted-foreground' web={{element: 'p'}}>
						{tokens.value}
					</Text>
					<If when={nearLimit.value}>
						<View class='flex items-center gap-1.5 font-medium text-warning' web={{element: 'p'}}>
							<TriangleAlert class='size-3.5 shrink-0' accessibilityElementsHidden />
							<Text class='shrink min-w-auto'>{store.getTranslation('chat.context_indicator.approaching_limit')}</Text>
						</View>
					</If>
				</ShadPopoverContent>
			</ShadPopover>
		</If>
	);
}
