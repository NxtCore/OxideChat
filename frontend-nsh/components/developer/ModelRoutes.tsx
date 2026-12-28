import {View, Text} from 'nsh';
import {each, Dynamic} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlDiv} from '../../ui/html';
import {ShadTooltip, ShadTooltipTrigger, ShadTooltipContent} from '../../ui';
import {ArrowRight, Shuffle} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {gatewayRoute} from '../../utils/developer';
import type {RouteResponse} from '../../../frontend/types/generated/RouteResponse';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function DeveloperModelRoutes(props: {routes: RouteResponse[]} & ComponentProps) {
	const store = useMainStore();

	/** The gateway route that takes the protocol, else its name (OCR has no gateway route). */
	function inbound(route: RouteResponse): string {
		const path = gatewayRoute(route.inbound);
		return path === route.inbound ? store.getTranslation(`developer.protocol.${route.inbound}`) : path;
	}

	function target(route: RouteResponse): string {
		return route.outbound ? store.getTranslation(`developer.protocol.${route.outbound}`) : store.getTranslation('developer.models.route_own_api');
	}

	const groups = computed(() =>
		[
			{
				id: 'native',
				icon: ArrowRight,
				class: 'bg-primary/10 text-primary',
				title: store.getTranslation('developer.models.routes_native'),
				lines: props.routes.filter(route => route.native).map(route => inbound(route)),
			},
			{
				id: 'converted',
				icon: Shuffle,
				class: 'text-muted-foreground',
				title: store.getTranslation('developer.models.routes_converted'),
				lines: props.routes.filter(route => !route.native).map(route => `${inbound(route)}  →  ${target(route)}`),
			},
		].filter(group => group.lines.length > 0)
	);

	return (
		<If when={groups.value.length}>
			<View class='shrink min-w-auto inline-flex items-center gap-1'>
				<Each of={each(groups.value)} key={group => group.id}>
					{group => (
						<ShadTooltip>
							<ShadTooltipTrigger asChild>
								<HtmlDiv
									class={cx('inline-flex items-center rounded-full px-1.5 py-0.5', group().class)}
									accessibilityLabel={[group().title, ...group().lines].join('. ')}
									tabindex='0'
									testID={`model-routes-${group().id}`}
								>
									<Dynamic class='h-3.5 w-3.5' is={group().icon} />
								</HtmlDiv>
							</ShadTooltipTrigger>
							<ShadTooltipContent class='max-w-md'>
								<Text class='mb-1 text-xs font-medium' web={{element: 'p'}}>
									{group().title}
								</Text>
								<Each of={each(group().lines)} key={line => line}>
									{line => (
										<Text class={cx('whitespace-pre font-mono text-xs')} web={{element: 'p'}}>
											{line()}
										</Text>
									)}
								</Each>
							</ShadTooltipContent>
						</ShadTooltip>
					)}
				</Each>
			</View>
		</If>
	);
}
