import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import SettingsProvidersSection from './Section';
import SettingsProvidersRouteCheck from './RouteCheck';
import SettingsProvidersRoutePath from './RoutePath';
import {ShadLabel, ShadInput, ShadButton} from '../../../ui';
import {Pencil} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {ROUTE_GROUPS, type ProviderSetup} from '../../../composables/useProviderSetup';
import {CHAT_PROTOCOLS, UPSTREAM_PATHS} from '../../../../legacy/types/generated/protocols';
import type {Protocol} from '../../../../legacy/types/generated/Protocol';
import {ref, computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';
import {attributes} from '../../../lib/page-parts';

export default function SettingsProvidersEndpoints(props: {setup: ProviderSetup} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`settings.providers.${key}`);
	const MODELS_PATH = '/v1/models';
	const editPaths = ref(false);
	const KNOWN_PATHS = new Set([...Object.values(UPSTREAM_PATHS), MODELS_PATH]);
	const extraPaths = computed(() => (props.setup.editableEndpoint ? Object.keys(props.setup.form.paths).filter(path => !KNOWN_PATHS.has(path)) : []));

	const rowAttrs = (protocol: Protocol) => ({
		class: 'border-b border-border last:border-b-0 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-2.5 sm:flex-nowrap',
		testID: `provider-protocol-${protocol}`,
		...attributes({'data-disabled': props.setup.locked(protocol) ? '' : undefined}),
	});

	return (
		<If
			when={props.setup.ownProtocol === undefined}
			else={
				<View class='shrink min-w-auto block space-y-5' classList={props.classList}>
					<SettingsProvidersSection
						title={t('setup.chat_title')}
						description={t('setup.chat_description')}
						actionsSlot={
							props.setup.editableEndpoint
								? () => (
										<ShadButton
											variant='outline'
											size='sm'
											testID='provider-paths'
											onClick={() => {
												editPaths.value = !editPaths.value;
											}}
											accessibilityState={{pressed: editPaths.value}}
										>
											<Pencil class='h-3.5 w-3.5' />
											<Text class='shrink min-w-auto'>{t('paths')}</Text>
										</ShadButton>
									)
								: undefined
						}
					>
						<If when={editPaths.value}>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{t('paths_hint')}
							</Text>
						</If>
						<View class='block -mx-5 border-y border-border'>
							<Each of={each(CHAT_PROTOCOLS)} key={protocol => protocol}>
								{protocol => (
									<View {...rowAttrs(protocol())}>
										<SettingsProvidersRouteCheck setup={props.setup} protocol={protocol()} />
										<SettingsProvidersRoutePath setup={props.setup} protocol={protocol()} edit={editPaths.value} />
										<>
											<If
												when={protocol() === props.setup.mainProtocol}
												else={
													<If
														when={props.setup.defaultMovable && props.setup.servedProtocols.includes(protocol())}
														else={<View class='block w-[4.5rem] shrink-0' />}
													>
														<ShadButton
															class='h-7 shrink-0 text-xs'
															variant='ghost'
															size='sm'
															testID={`provider-protocol-own-${protocol()}`}
															onClick={() => {
																props.setup.makeDefault(protocol());
															}}
														>
															<Text class='shrink min-w-auto'>{t('setup.chat_make_default')}</Text>
														</ShadButton>
													</If>
												}
											>
												<Text
													class='shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-foreground'
													testID='provider-protocol-default'
												>
													{t('setup.chat_default')}
												</Text>
											</If>
										</>
									</View>
								)}
							</Each>
						</View>
						<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
							{t('setup.chat_hint')}
						</Text>
					</SettingsProvidersSection>
					<SettingsProvidersSection title={t('setup.routes_title')} description={t('setup.routes_description')}>
						<Each of={each(ROUTE_GROUPS)} key={group => group.label}>
							{group => (
								<View class='block -mx-5'>
									<Text class='border-y border-border bg-muted/40 px-5 py-1.5 text-xs font-medium text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation(group().label)}
									</Text>
									<View class='block '>
										<Each of={each(group().protocols.filter(props.setup.offered))} key={protocol => protocol}>
											{protocol => (
												<View {...rowAttrs(protocol())}>
													<SettingsProvidersRouteCheck setup={props.setup} protocol={protocol()} />
													<SettingsProvidersRoutePath setup={props.setup} protocol={protocol()} edit={editPaths.value} />
												</View>
											)}
										</Each>
									</View>
								</View>
							)}
						</Each>
						<Each of={each(editPaths.value ? extraPaths.value : [])} key={path => path}>
							{path => (
								<View class='-mx-5 flex items-center gap-3 border-t border-border px-5 py-2.5'>
									<ShadLabel class='w-44 shrink-0 pl-7 font-mono text-xs font-normal' for={`provider-path-${path()}`}>
										<Text class='shrink min-w-auto'>{path()}</Text>
									</ShadLabel>
									<ShadInput
										class='h-8 font-mono text-xs'
										id={`provider-path-${path()}`}
										modelValue={props.setup.form.paths[path()]}
										onUpdateModelValue={($value: any) => {
											props.setup.form.paths[path()] = $value;
										}}
										type='text'
										placeholder={path()}
									/>
								</View>
							)}
						</Each>
						<If when={editPaths.value}>
							<View class='-mx-5 -mb-5 flex items-center gap-3 border-t border-border px-5 py-2.5'>
								<ShadLabel class='w-44 shrink-0 pl-7 font-normal' for='provider-path-models'>
									<Text class='shrink min-w-auto'>{t('paths_models')}</Text>
								</ShadLabel>
								<ShadInput
									class='h-8 font-mono text-xs'
									id='provider-path-models'
									modelValue={props.setup.form.paths[MODELS_PATH]}
									onUpdateModelValue={($value: any) => {
										props.setup.form.paths[MODELS_PATH] = $value;
									}}
									type='text'
									placeholder={MODELS_PATH}
									testID='provider-path-models'
								/>
							</View>
						</If>
					</SettingsProvidersSection>
				</View>
			}
		>
			<SettingsProvidersSection title={t('setup.endpoints_title')}>
				<Text class='text-sm text-muted-foreground' testID='provider-endpoints-own-api' web={{element: 'p'}}>
					{t('setup.endpoints_own_api')}
				</Text>
				<Each of={each(extraPaths.value)} key={path => path}>
					{path => (
						<View class='flex items-center gap-3'>
							<ShadLabel class='w-44 shrink-0 font-mono text-xs font-normal' for={`provider-path-${path()}`}>
								<Text class='shrink min-w-auto'>{path()}</Text>
							</ShadLabel>
							<ShadInput
								class='h-8 font-mono text-xs'
								id={`provider-path-${path()}`}
								modelValue={props.setup.form.paths[path()]}
								onUpdateModelValue={($value: any) => {
									props.setup.form.paths[path()] = $value;
								}}
								type='text'
								placeholder={path()}
							/>
						</View>
					)}
				</Each>
			</SettingsProvidersSection>
		</If>
	);
}
