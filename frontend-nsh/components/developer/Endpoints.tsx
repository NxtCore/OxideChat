import {cx} from '../../lib/utils';
import {window} from '../../lib/browser';
import {View, Text} from 'nsh';
import {each} from '../../lib/vue';
import {ShadButton, ShadBadge} from '../../ui';
import {Copy} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {ref, onMounted} from '../../lib/vue';
import {GATEWAY_ENDPOINTS} from '../../utils/developer';
import type {ComponentProps} from '../../lib/vue';

export default function DeveloperEndpoints(props: {routes?: boolean} & ComponentProps) {
	const store = useMainStore();
	const origin = ref('');

	onMounted(() => {
		origin.value = window.location.origin;
	});

	return (
		<View class='shrink min-w-auto block space-y-4'>
			<Each of={each(GATEWAY_ENDPOINTS)} key={endpoint => endpoint.id}>
				{endpoint => (
					<View class='block rounded-lg border border-border bg-card p-4' testID={`endpoint-${endpoint().id}`}>
						<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
							{store.getTranslation(endpoint().label)}
						</Text>
						<View class='mt-2 flex items-center gap-2'>
							<Text
								class={cx('font-mono min-w-0 flex-1 break-all rounded-md bg-muted px-3 py-1.5 text-sm text-foreground')}
								testID={`endpoint-url-${endpoint().id}`}
							>
								{origin.value}
								{endpoint().path}
							</Text>
							<ShadButton
								variant='outline'
								size='icon'
								accessibilityLabel={store.getTranslation('developer.reveal.copy')}
								onClick={() => {
									store.copyToClipboard(`${origin.value}${endpoint().path}`);
								}}
							>
								<Copy class='h-4 w-4' />
							</ShadButton>
						</View>
						<If when={endpoint().hint}>
							<Text class='mt-2 text-xs text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation(endpoint().hint)}
							</Text>
						</If>
						<If when={props.routes}>
							<View
								class='mt-4 grid gap-x-6 gap-y-2 border-t border-border pt-4 sm:grid-cols-2'
								testID={`gateway-routes-${endpoint().id}`}
								web={{element: 'ul'}}
							>
								<Each of={each(endpoint().routes)} key={route => route.path}>
									{route => (
										<View
											class='shrink flex min-w-0 items-center gap-2 text-xs'
											testID={`gateway-route-${endpoint().id === 'openai' ? '' : `${endpoint().id}-`}${route().path.slice(1).replaceAll('/', '-')}`}
											web={{element: 'li'}}
										>
											<ShadBadge class='w-12 shrink-0 justify-center font-mono' variant='outline'>
												<Text class='shrink min-w-auto'>{route().method}</Text>
											</ShadBadge>
											<Text class='min-w-auto font-mono shrink-0 text-foreground'>{route().path}</Text>
											<Text class='shrink truncate text-muted-foreground'>
												{store.getTranslation(route().type ? `developer.model_type.${route().type}` : 'developer.endpoints.models')}
											</Text>
										</View>
									)}
								</Each>
							</View>
						</If>
					</View>
				)}
			</Each>
		</View>
	);
}
