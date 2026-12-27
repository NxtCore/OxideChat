import {View, Text} from 'nsh';
import {useModel, useEmit, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlImg, Markup, HtmlButton} from '../../ui/html';
import {ShadSeparator, ShadButton} from '../../ui';
import {NuxtLink} from '../../lib/nuxt';
import {Bot, EyeOff, Plus, Swords, Wand2} from '../../lib/icons';
import ChatComposer from './ChatComposer';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import {useModelStore} from '../../stores/modelStore';
import {useIconsStore} from '../../stores/icons';
import {sanitizeSvg} from '../../../frontend/utils/sanitizeSvg';
import {DEFAULT_STARTER_KEYS} from '../../../frontend/utils/starters';
import {ADMIN_PROVIDERS_EDIT} from '../../../frontend/types/generated/permissions';
import {useMarkdown} from '../../composables/useMarkdown';
import {computed} from '../../lib/vue';
import {isArena, providerModelId} from '../../../frontend/utils/presets';
import {formatHours} from '../../../frontend/utils/duration';
import type {ComponentProps} from '../../lib/vue';

export default function ChatEmptyState(props: ComponentProps) {
	const temporary = useModel<boolean>(props, 'temporary', {default: false});

	const emit = useEmit(props);

	const store = useMainStore();
	const chatStore = useChatStore();
	const modelStore = useModelStore();

	const {renderComplete} = useMarkdown();

	const preset = computed(() => modelStore.selectedModel?.preset ?? null);
	const level = computed(() => modelStore.selectedModel?.level ?? null);

	const model = computed(() => modelStore.selectedModel);
	const canEditProviders = computed(() => store.hasPermission(ADMIN_PROVIDERS_EDIT));

	const resolvedStarters = computed<string[]>(() => {
		if (preset.value) return preset.value.starters;
		if (!model.value) return [];
		const configured = store.base?.default_starters;
		if (Array.isArray(configured)) return configured;
		return DEFAULT_STARTER_KEYS.map(key => {
			const value = store.getTranslation(key);
			return value !== key ? value.trim() : '';
		}).filter(Boolean);
	});

	const presetSubtitle = computed(() => {
		const value = preset.value;
		if (!value) return '';
		if (isArena(value)) return store.getTranslation('presets.arena.picker_subtitle', {count: String(value.levels.length)});
		return store.getTranslation('presets.empty_state.on_model', {model: level.value?.model?.display_name ?? value.base_model?.display_name ?? value.key});
	});

	const modelName = computed(() => model.value?.display_name.replace(/^[^:]+:\s+/, '') || model.value?.display_name);

	const modelDescription = computed(() => model.value?.description?.trim() || null);

	const iconStore = useIconsStore();

	const providerIcon = computed(() => (model.value ? iconStore.getProviderIcon(model.value.provider.name, providerModelId(model.value)) : null));

	const descriptionClass =
		'prose prose-sm dark:prose-invert mb-8 w-full max-w-2xl text-center text-muted-foreground [&_ol]:list-inside [&_ol]:pl-0 [&_ul]:list-inside [&_ul]:pl-0';

	const username = computed(() => store.auth.user?.username || store.getTranslation('chat.empty_state.username_default'));

	const greeting = computed(() => {
		const hour = new Date().getHours();
		if (hour < 12) return store.getTranslation('chat.empty_state.greeting_morning');
		if (hour < 18) return store.getTranslation('chat.empty_state.greeting_afternoon');
		return store.getTranslation('chat.empty_state.greeting_evening');
	});

	const description = computed(() => {
		const placeholders = [
			store.getTranslation('chat.empty_state.desc_1'),
			store.getTranslation('chat.empty_state.desc_2'),
			store.getTranslation('chat.empty_state.desc_3'),
			store.getTranslation('chat.empty_state.desc_4'),
			store.getTranslation('chat.empty_state.desc_5'),
		];
		return placeholders[Math.floor(Math.random() * placeholders.length)];
	});

	function onSend(content: string, parts?: any[]) {
		if (!content && (!parts || parts.length === 0)) return;
		emit('send', content, parts);
	}

	return (
		<View class={cx('shrink min-w-auto flex flex-1 flex-col items-center justify-center p-8', props.class)}>
			<If
				when={preset.value}
				else={
					<If
						when={model.value}
						else={
							<If
								when={modelStore.loadFailed}
								else={
									<If
										when={modelStore.noModels}
										else={
											<>
												<HtmlImg class='shrink h-20 w-20 mb-8 object-contain' src={store.appIcon} alt='' />
												<Text class='shrink mb-2 text-2xl font-semibold text-foreground' role='header' accessibilityLevel={1}>
													{greeting.value}
													{', '}
													{username.value}
												</Text>
												<Text class='shrink mb-8 max-w-md text-center text-muted-foreground' web={{element: 'p'}}>
													{description.value}
												</Text>
											</>
										}
									>
										<View
											class='shrink mb-8 flex w-full max-w-md flex-col items-center rounded-2xl border border-border bg-card p-6 text-center shadow-sm'
											testID='zero-model-card'
										>
											<HtmlImg class='shrink mb-4 h-14 w-14 object-contain' src={store.appIcon} alt='' />
											<Text class='shrink mb-2 text-xl font-semibold text-foreground' role='header' accessibilityLevel={1}>
												{store.getTranslation('chat.empty_state.no_models_title')}
											</Text>
											<Text class='shrink text-sm text-muted-foreground' web={{element: 'p'}}>
												{store.getTranslation(
													canEditProviders.value ? 'chat.empty_state.no_models_admin_desc' : 'chat.empty_state.no_models_user_desc'
												)}
											</Text>
											<If when={canEditProviders.value}>
												<ShadButton class='mt-5' asChild testID='setup-provider-cta'>
													<NuxtLink to='/settings/providers/new'>
														<Plus class='h-4 w-4' />
														<Text>{store.getTranslation('chat.empty_state.add_provider_cta')}</Text>
													</NuxtLink>
												</ShadButton>
											</If>
										</View>
									</If>
								}
							>
								<View
									class='shrink mb-8 flex w-full max-w-md flex-col items-center gap-3 rounded-2xl border border-border bg-card p-6 text-center shadow-sm'
									testID='models-load-error'
								>
									<Text class='shrink text-sm text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.models.load_error')}
									</Text>
									<ShadButton
										variant='outline'
										size='sm'
										testID='models-load-retry'
										onClick={() => {
											modelStore.fetchModels();
										}}
									>
										<Text class='shrink min-w-auto'>{store.getTranslation('chat.stream_error.retry')}</Text>
									</ShadButton>
								</View>
							</If>
						}
					>
						<View class='shrink mb-6 flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl bg-muted' testID='model-empty-state'>
							<If
								when={model.value.icon}
								else={
									<If
										when={providerIcon.value?.type === 'svg'}
										else={
											<If when={providerIcon.value?.type === 'png'} else={<Bot class='h-8 w-8 text-muted-foreground' />}>
												<HtmlImg class='shrink h-full w-full object-contain p-3' src={providerIcon.value.icon} alt='' />
											</If>
										}
									>
										<Markup class='shrink h-full w-full p-3 [&>svg]:h-full [&>svg]:w-full' html={sanitizeSvg(providerIcon.value.icon)} />
									</If>
								}
							>
								<HtmlImg class='shrink h-full w-full object-cover' src={model.value.icon} alt='' />
							</If>
						</View>
						<Text
							class={cx('shrink text-2xl font-semibold text-foreground', {'mb-8': !modelDescription.value})}
							testID='model-empty-state-name'
							role='header'
							accessibilityLevel={1}
						>
							{modelName.value}
						</Text>
						<If when={modelDescription.value}>
							<ShadSeparator class='my-6 max-w-2xl' />
							<Markup class={cx('shrink', descriptionClass)} testID='chat-description' html={renderComplete(modelDescription.value)} />
						</If>
					</If>
				}
			>
				<View class='shrink mb-6 flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl bg-primary/10' testID='preset-empty-state'>
					<If
						when={preset.value.icon}
						else={
							<If when={isArena(preset.value)} else={<Wand2 class='h-8 w-8 text-primary' />}>
								<Swords class='h-8 w-8 text-primary' />
							</If>
						}
					>
						<HtmlImg class='shrink h-full w-full object-cover' src={preset.value.icon} alt='' />
					</If>
				</View>
				<Text class='shrink text-2xl font-semibold text-foreground' role='header' accessibilityLevel={1}>
					{preset.value.name}
				</Text>
				<ShadSeparator class='my-6 max-w-2xl' />
				<If
					when={preset.value.description}
					else={
						<Text class='shrink mb-8 max-w-2xl text-center text-muted-foreground' web={{element: 'p'}}>
							{presetSubtitle.value}
						</Text>
					}
				>
					<Markup class={cx('shrink', descriptionClass)} testID='chat-description' html={renderComplete(preset.value.description)} />
				</If>
			</If>
			<View class='shrink block mb-4 w-full max-w-2xl'>
				<View class='mb-2 flex items-center justify-end gap-2'>
					<HtmlButton
						class={cx(
							'border-border shrink min-w-auto inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
							temporary.value
								? 'border-primary/40 bg-primary/15 text-primary'
								: 'border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground'
						)}
						type='button'
						testID='temporary-chat-toggle'
						onClick={() => {
							temporary.value = !temporary.value;
						}}
						accessibilityState={{pressed: temporary.value}}
					>
						<EyeOff class='h-3.5 w-3.5' />
						<Text class='shrink min-w-auto'>{store.getTranslation('chat.temporary.toggle')}</Text>
					</HtmlButton>
				</View>
				<ChatComposer onSend={onSend} />
				<If when={temporary.value}>
					<Text class='mt-2 text-center text-xs text-muted-foreground' testID='temporary-chat-hint' web={{element: 'p'}}>
						{store.getTranslation('chat.temporary.active_hint', {time: formatHours(store.base?.temporary_chats.retention_hours ?? 24, store.base?.language)})}
					</Text>
				</If>
			</View>
			<If when={resolvedStarters.value.length > 0}>
				<View class='shrink grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2'>
					<Each of={each(resolvedStarters.value)} key={starter => starter}>
						{starter => (
							<HtmlButton
								class='shrink rounded-xl border border-border bg-card px-4 py-3 text-left text-sm text-foreground transition-colors hover:bg-accent disabled:opacity-50'
								testID={preset.value ? 'preset-starter' : 'chat-starter'}
								disabled={chatStore.isStreaming}
								onClick={() => {
									onSend(starter(), [{type: 'text', text: starter()}]);
								}}
							>
								<Text>{starter()}</Text>
							</HtmlButton>
						)}
					</Each>
				</View>
			</If>
		</View>
	);
}
