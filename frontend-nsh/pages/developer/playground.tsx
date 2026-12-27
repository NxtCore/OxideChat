import {View, Text, Scroll} from 'nsh';
import {unref, each, onKeys, allKeys} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import DeveloperModelCombobox from '../../components/developer/ModelCombobox';
import {
	ShadSkeleton,
	ShadButton,
	ShadTabs,
	ShadTabsList,
	ShadTabsTrigger,
	ShadTabsContent,
	ShadTextarea,
	ShadLabel,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadInput,
	ShadSwitch,
} from '../../ui';
import {NuxtLink} from '../../lib/nuxt';
import {AlertTriangle, CheckCircle2, Copy, Eraser, KeyRound, Loader2, RotateCcw, Send as SendIcon, Square} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useDeveloperStore} from '../../stores/developerStore';
import ReasoningBlock from '../../components/chat/ReasoningBlock';
import {useRoute} from '../../lib/nuxt';
import {ref, reactive, computed, watch, nextTick, onMounted, onBeforeUnmount} from '../../lib/vue';
import {usePlaygroundChat} from '../../composables/usePlaygroundChat';
import {useMarkdown} from '../../composables/useMarkdown';
import {gatewaySnippets, gatewayBaseUrl, formatLatency, maskedKey} from '../../utils/developer';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'developer.nav.playground', titleFallback: 'Playground'};

export default function PagesDeveloperPlayground(props: ComponentProps) {
	const LANGUAGES = ['curl', 'python', 'javascript'] as const;

	const store = useMainStore();
	const developer = useDeveloperStore();
	const route = useRoute();

	const tab = ref('chat');
	const keyId = ref('');
	const prompt = ref('');
	const scroller = ref<HTMLElement | null>(null);
	const settings = reactive({model: '', system: '', temperature: '' as string | number, maxTokens: '' as string | number, stream: true});
	const chat = usePlaygroundChat(settings, code =>
		store.getTranslation(code === 'not_authenticated' ? 'developer.playground.session_expired' : 'developer.playground.error')
	);
	const {renderStreaming, highlightRevision} = useMarkdown();
	const reasoningHtmlCache = new Map<number, {text: string; rev: number; html: string}>();
	function renderedReasoningFor(index: number, reasoning: string): string {
		const rev = highlightRevision.value;
		const cached = reasoningHtmlCache.get(index);
		if (cached && cached.text === reasoning && cached.rev === rev) return cached.html;
		const html = renderStreaming(reasoning);
		reasoningHtmlCache.set(index, {text: reasoning, rev, html});
		return html;
	}

	const usableKeys = computed(() => developer.activeKeys.filter(key => key.scopes.includes('inference:write')));
	const selectedKey = computed(() => developer.keys.find(key => key.id === keyId.value));
	const nonChatModels = computed(() => new Set(developer.models.filter(model => model.type !== 'chat').map(model => model.id)));
	const models = computed(() => (selectedKey.value ? (developer.teamById(selectedKey.value.team_id)?.models ?? []).filter(id => !nonChatModels.value.has(id)) : []));
	const missingHint = computed(() => {
		if (!keyId.value) return store.getTranslation('developer.playground.pick_key');
		return settings.model ? '' : store.getTranslation('developer.playground.pick_model');
	});
	const canSend = computed(() => !missingHint.value && prompt.value.trim() !== '');
	const snippets = computed(() => {
		const draft = prompt.value.trim();
		const body = chat.requestBody.value;
		const messages = draft ? [...body.messages, {role: 'user', content: draft}] : body.messages;
		return gatewaySnippets(true ? gatewayBaseUrl() : '', {...body, messages});
	});

	function isLast(index: number) {
		return index === chat.messages.value.length - 1;
	}

	function send() {
		if (!canSend.value || chat.running.value) return;
		const text = prompt.value.trim();
		prompt.value = '';
		chat.send(text, keyId.value);
	}

	function regenerate() {
		if (keyId.value) chat.regenerate(keyId.value);
	}

	watch(keyId, () => {
		if (!models.value.includes(settings.model)) settings.model = models.value[0] ?? '';
	});

	watch(
		() => chat.messages.value.map(message => message.content.length + (message.reasoning?.length ?? 0) + (message.metrics?.totalMs ?? 0)).join(),
		() => nextTick(() => scroller.value?.scrollTo({top: scroller.value.scrollHeight}))
	);

	function applyDefaults() {
		const wanted = String(route.query.model ?? '');
		const owner = usableKeys.value.find(key => developer.teamById(key.team_id)?.models.includes(wanted));
		const linked = usableKeys.value.find(key => key.id === route.query.key);
		keyId.value = linked?.id ?? (wanted ? owner?.id : undefined) ?? usableKeys.value[0]?.id ?? '';
		nextTick(() => {
			if (wanted && models.value.includes(wanted)) settings.model = wanted;
		});
	}

	onMounted(() => {
		developer
			.ensureLoaded()
			.then(applyDefaults)
			.catch(() => {});
		developer.ensureModels().catch(() => {});
	});

	onBeforeUnmount(chat.stop);

	return (
		<View class='shrink min-w-auto block w-full space-y-4'>
			<View class='block'>
				<Text class='text-lg font-semibold text-foreground' role='header' accessibilityLevel={2}>
					{store.getTranslation('developer.playground.title')}
				</Text>
				<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
					{store.getTranslation('developer.playground.description')}
				</Text>
			</View>
			<If
				when={!developer.loaded && !developer.error}
				else={
					<If
						when={developer.error}
						else={
							<If
								when={!usableKeys.value.length}
								else={
									<View class='flex flex-col-reverse gap-4 xl:grid xl:grid-cols-[minmax(0,1fr)_19rem]'>
										<View class='shrink block min-w-0 rounded-lg border border-border bg-card'>
											<ShadTabs
												class='flex h-full flex-col gap-0'
												modelValue={tab.value}
												onUpdateModelValue={($value: any) => {
													tab.value = $value;
												}}
											>
												<View class='flex items-center justify-between gap-2 border-b border-border p-2'>
													<ShadTabsList>
														<ShadTabsTrigger value='chat'>
															<Text class='shrink min-w-auto'>{store.getTranslation('developer.playground.tab_chat')}</Text>
														</ShadTabsTrigger>
														<ShadTabsTrigger value='code' testID='playground-tab-code'>
															<Text class='shrink min-w-auto'>{store.getTranslation('developer.playground.tab_code')}</Text>
														</ShadTabsTrigger>
														<ShadTabsTrigger value='details' testID='playground-tab-details'>
															<Text class='shrink min-w-auto'>{store.getTranslation('developer.playground.tab_details')}</Text>
														</ShadTabsTrigger>
													</ShadTabsList>
													<If when={unref(chat).messages.value.length}>
														<ShadButton variant='ghost' size='sm' testID='playground-clear' onClick={unref(chat).clear}>
															<Eraser class='h-3.5 w-3.5' />
															<Text class='shrink min-w-auto'>{store.getTranslation('developer.playground.clear')}</Text>
														</ShadButton>
													</If>
												</View>
												<ShadTabsContent class='mt-0 flex flex-col' value='chat'>
													<Scroll
														keyboardShouldPersistTaps='handled'
														class={cx('h-[50dvh]')}
														contentClass={cx('space-y-4 p-4', unref(chat).messages.value.length ? 'block' : 'grow')}
														ref={(el: any) => {
															scroller.value = dom(el);
														}}
														testID='playground-output'
													>
														<If when={!unref(chat).messages.value.length}>
															<View
																class='flex grow items-center justify-center px-6 text-center text-sm text-muted-foreground'
																web={{element: 'p'}}
															>
																<Text class='shrink min-w-auto'>{store.getTranslation('developer.playground.empty')}</Text>
															</View>
														</If>
														<Each of={each(unref(chat).messages.value)} key={(message, index) => index}>
															{(message, index) => (
																<View class='block' testID={`playground-${message().role}`}>
																	<Text class='mb-1 text-xs font-medium text-muted-foreground' web={{element: 'p'}}>
																		{store.getTranslation(
																			message().role === 'user' ? 'developer.playground.you' : 'developer.playground.assistant'
																		)}
																	</Text>
																	<If when={message().reasoning}>
																		<ReasoningBlock
																			class='mb-2'
																			html={renderedReasoningFor(index(), message().reasoning)}
																			open={message().reasoningOpen ?? !message().content}
																			onUpdateOpen={($event: any) => {
																				message().reasoningOpen = $event;
																			}}
																		/>
																	</If>
																	<If
																		when={message().content}
																		else={
																			<If when={!message().error && unref(chat).running.value}>
																				<Loader2 class='h-4 w-4 animate-spin text-muted-foreground' />
																			</If>
																		}
																	>
																		<Text
																			class={cx(
																				'whitespace-pre-wrap break-words rounded-md p-3 text-sm text-foreground',
																				message().role === 'user' ? 'bg-accent/50' : 'bg-muted/50'
																			)}
																		>
																			{message().content}
																		</Text>
																	</If>
																	<If when={message().error}>
																		<View
																			class='flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-foreground'
																			role='alert'
																		>
																			<Text class={cx('shrink min-w-0 break-words')}>{message().error}</Text>
																			<If when={isLast(index()) && !unref(chat).running.value}>
																				<ShadButton variant='outline' size='sm' onClick={regenerate}>
																					<RotateCcw class='h-3.5 w-3.5' />
																					<Text class='shrink min-w-auto'>
																						{store.getTranslation('developer.playground.retry')}
																					</Text>
																				</ShadButton>
																			</If>
																		</View>
																	</If>
																	<If when={message().metrics && (!unref(chat).running.value || !isLast(index()))}>
																		<View
																			class='mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground'
																			testID='playground-metrics'
																		>
																			<If when={message().metrics.stopped}>
																				<Text class='shrink min-w-auto'>
																					{store.getTranslation('developer.playground.stopped')}
																				</Text>
																			</If>
																			<If when={message().metrics.ttftMs !== null}>
																				<Text class='shrink min-w-auto'>
																					{store.getTranslation('developer.playground.ttft', {
																						value: formatLatency(message().metrics.ttftMs),
																					})}
																				</Text>
																			</If>
																			<If when={message().metrics.totalMs !== null}>
																				<Text class='shrink min-w-auto'>
																					{store.getTranslation('developer.playground.total', {
																						value: formatLatency(message().metrics.totalMs),
																					})}
																				</Text>
																			</If>
																			<If when={message().metrics.inputTokens !== null}>
																				<Text class='shrink min-w-auto'>
																					{store.getTranslation('developer.playground.tokens', {
																						input: message().metrics.inputTokens,
																						output: message().metrics.outputTokens ?? 0,
																					})}
																				</Text>
																			</If>
																			<If when={message().metrics.finishReason}>
																				<Text class='shrink min-w-auto'>
																					{store.getTranslation('developer.playground.finish', {
																						value: message().metrics.finishReason,
																					})}
																				</Text>
																			</If>
																			<If when={message().metrics.requestId}>
																				<HtmlButton
																					class='shrink min-w-auto inline-flex items-center gap-1 font-mono hover:text-foreground'
																					type='button'
																					accessibilityHint={store.getTranslation('developer.playground.copy_request_id')}
																					onClick={() => {
																						store.copyToClipboard(message().metrics.requestId ?? '');
																					}}
																				>
																					<Text class='shrink min-w-auto'>{message().metrics.requestId.slice(0, 8)}</Text>
																					<Copy class='h-3 w-3' />
																				</HtmlButton>
																			</If>
																			<If when={isLast(index()) && !message().error && !unref(chat).running.value}>
																				<HtmlButton
																					class='shrink min-w-auto inline-flex items-center gap-1 hover:text-foreground'
																					type='button'
																					testID='playground-regenerate'
																					onClick={regenerate}
																				>
																					<RotateCcw class='h-3 w-3' />
																					<Text class='shrink min-w-auto'>
																						{store.getTranslation('developer.playground.regenerate')}
																					</Text>
																				</HtmlButton>
																			</If>
																		</View>
																	</If>
																</View>
															)}
														</Each>
													</Scroll>
													<View class='block border-t border-border p-3'>
														<ShadTextarea
															modelValue={prompt.value}
															onUpdateModelValue={($value: any) => {
																prompt.value = $value;
															}}
															rows='3'
															testID='playground-prompt'
															accessibilityLabel={store.getTranslation('developer.playground.prompt')}
															placeholder={store.getTranslation('developer.playground.prompt_placeholder')}
															onKeydown={allKeys(onKeys('enter.ctrl.exact.prevent', send), onKeys('enter.meta.exact.prevent', send))}
														/>
														<View class='mt-2 flex items-center justify-between gap-2'>
															<Text class='shrink min-w-auto text-xs text-muted-foreground'>
																{missingHint.value || store.getTranslation('developer.playground.shortcut')}
															</Text>
															<If
																when={!unref(chat).running.value}
																else={
																	<ShadButton variant='outline' testID='playground-stop' onClick={unref(chat).stop}>
																		<Square class='h-4 w-4' />
																		<Text class='shrink min-w-auto'>{store.getTranslation('developer.playground.stop')}</Text>
																	</ShadButton>
																}
															>
																<ShadButton disabled={!canSend.value} testID='playground-send' onClick={send}>
																	<SendIcon class='h-4 w-4' />
																	<Text class='shrink min-w-auto'>{store.getTranslation('developer.playground.send')}</Text>
																</ShadButton>
															</If>
														</View>
													</View>
												</ShadTabsContent>
												<ShadTabsContent class='mt-0 p-4' value='code'>
													<ShadTabs defaultValue='curl'>
														<ShadTabsList>
															<Each of={each(LANGUAGES)} key={language => language}>
																{language => (
																	<ShadTabsTrigger value={language()}>
																		<Text class='shrink min-w-auto'>
																			{store.getTranslation(`developer.playground.lang_${language()}`)}
																		</Text>
																	</ShadTabsTrigger>
																)}
															</Each>
														</ShadTabsList>
														<Each of={each(LANGUAGES)} key={language => language}>
															{language => (
																<ShadTabsContent value={language()}>
																	<View class='block relative rounded-md bg-muted'>
																		<ShadButton
																			class='absolute right-2 top-2'
																			variant='ghost'
																			size='icon'
																			accessibilityLabel={store.getTranslation('developer.reveal.copy')}
																			onClick={() => {
																				store.copyToClipboard(snippets.value[language()]);
																			}}
																		>
																			<Copy class='h-4 w-4' />
																		</ShadButton>
																		<Scroll
																			keyboardShouldPersistTaps='handled'
																			class={cx(
																				'font-mono max-h-[60dvh] text-xs leading-relaxed text-foreground whitespace-nowrap'
																			)}
																			contentClass='block p-4 pr-12'
																			testID={`playground-code-${language()}`}
																		>
																			<Text class='font-mono'>{snippets.value[language()]}</Text>
																		</Scroll>
																	</View>
																</ShadTabsContent>
															)}
														</Each>
													</ShadTabs>
													<Text class='mt-3 text-xs text-muted-foreground' web={{element: 'p'}}>
														{store.getTranslation('developer.playground.code_hint')}
													</Text>
												</ShadTabsContent>
												<ShadTabsContent class='mt-0 space-y-4 p-4' value='details'>
													<If
														when={!unref(chat).lastRequest.value}
														else={
															<>
																<View class='block'>
																	<Text class='mb-1.5 text-xs font-medium text-muted-foreground' web={{element: 'p'}}>
																		{store.getTranslation('developer.playground.request')}
																	</Text>
																	<Scroll
																		keyboardShouldPersistTaps='handled'
																		class='font-mono max-h-80 rounded-md bg-muted text-xs text-foreground whitespace-nowrap'
																		contentClass='block p-3'
																		testID='playground-request'
																	>
																		<Text>{JSON.stringify(unref(chat).lastRequest.value, null, 2)}</Text>
																	</Scroll>
																</View>
																<If when={unref(chat).lastHeaders.value.length}>
																	<View class='block'>
																		<Text class='mb-1.5 text-xs font-medium text-muted-foreground' web={{element: 'p'}}>
																			{store.getTranslation('developer.playground.response_headers')}
																		</Text>
																		<View class='block space-y-1 rounded-md bg-muted p-3 font-mono text-xs'>
																			<Each of={each(unref(chat).lastHeaders.value)} key={entry => entry[0]}>
																				{entry => (
																					<View class='flex flex-wrap gap-x-2'>
																						<Text class='shrink min-w-auto text-muted-foreground'>{entry()[0]}</Text>
																						<Text class={cx('shrink min-w-auto break-all text-foreground')}>
																							{entry()[1]}
																						</Text>
																					</View>
																				)}
																			</Each>
																		</View>
																	</View>
																</If>
															</>
														}
													>
														<Text class='py-10 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
															{store.getTranslation('developer.playground.details_empty')}
														</Text>
													</If>
												</ShadTabsContent>
											</ShadTabs>
										</View>
										<View class='shrink block space-y-4 xl:self-start rounded-lg border border-border bg-card p-4' web={{element: 'aside'}}>
											<View class='block space-y-1.5'>
												<ShadLabel>
													<Text class='shrink min-w-auto'>{store.getTranslation('developer.playground.key')}</Text>
												</ShadLabel>
												<ShadSelect
													modelValue={keyId.value}
													onUpdateModelValue={($value: any) => {
														keyId.value = $value;
													}}
												>
													<ShadSelectTrigger class='w-full' testID='playground-key'>
														<ShadSelectValue placeholder={store.getTranslation('developer.playground.pick_key')} />
													</ShadSelectTrigger>
													<ShadSelectContent>
														<Each of={each(usableKeys.value)} key={apiKey => apiKey.id}>
															{apiKey => (
																<ShadSelectItem value={apiKey().id}>
																	<Text>{apiKey().name}</Text>
																</ShadSelectItem>
															)}
														</Each>
													</ShadSelectContent>
												</ShadSelect>
												<If when={selectedKey.value}>
													<Text class='truncate font-mono text-xs text-muted-foreground' web={{element: 'p'}}>
														{maskedKey(selectedKey.value)}
													</Text>
												</If>
												<If when={selectedKey.value}>
													<View
														class='flex items-start gap-2 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground'
														testID='playground-session-auth'
													>
														<CheckCircle2 class='mt-0.5 h-3.5 w-3.5 shrink-0 text-primary' />
														<Text class='shrink min-w-auto leading-snug' web={{element: 'p'}}>
															{store.getTranslation('developer.playground.session_auth_hint')}
														</Text>
													</View>
												</If>
											</View>
											<View class='block space-y-1.5'>
												<ShadLabel>
													<Text class='shrink min-w-auto'>{store.getTranslation('developer.playground.model')}</Text>
												</ShadLabel>
												<DeveloperModelCombobox
													modelValue={settings.model}
													onUpdateModelValue={($value: any) => {
														settings.model = $value;
													}}
													models={models.value}
													disabled={!models.value.length}
												/>
											</View>
											<View class='block space-y-1.5'>
												<ShadLabel for='playground-system'>
													<Text class='shrink min-w-auto'>{store.getTranslation('developer.playground.system')}</Text>
												</ShadLabel>
												<ShadTextarea
													id='playground-system'
													modelValue={settings.system}
													onUpdateModelValue={($value: any) => {
														settings.system = $value;
													}}
													rows='3'
													placeholder={store.getTranslation('developer.playground.system_placeholder')}
												/>
											</View>
											<View class='grid grid-cols-2 gap-3'>
												<View class='shrink block space-y-1.5'>
													<ShadLabel for='playground-temperature'>
														<Text class='shrink min-w-auto'>{store.getTranslation('developer.playground.temperature')}</Text>
													</ShadLabel>
													<ShadInput
														id='playground-temperature'
														modelValue={settings.temperature}
														onUpdateModelValue={($value: any) => {
															settings.temperature = $value;
														}}
														type='number'
														min='0'
														max='2'
														step='0.1'
														placeholder={store.getTranslation('developer.playground.default')}
													/>
												</View>
												<View class='shrink block space-y-1.5'>
													<ShadLabel for='playground-max-tokens'>
														<Text class='shrink min-w-auto'>{store.getTranslation('developer.playground.max_tokens')}</Text>
													</ShadLabel>
													<ShadInput
														id='playground-max-tokens'
														modelValue={settings.maxTokens}
														onUpdateModelValue={($value: any) => {
															settings.maxTokens = $value;
														}}
														type='number'
														min='1'
														step='1'
														placeholder={store.getTranslation('developer.playground.default')}
													/>
												</View>
											</View>
											<View class='flex items-center justify-between gap-2'>
												<ShadLabel for='playground-stream'>
													<Text class='shrink min-w-auto'>{store.getTranslation('developer.playground.stream')}</Text>
												</ShadLabel>
												<ShadSwitch
													id='playground-stream'
													modelValue={settings.stream}
													onUpdateModelValue={($value: any) => {
														settings.stream = $value;
													}}
												/>
											</View>
										</View>
									</View>
								}
							>
								<View class='flex flex-col items-center gap-2 rounded-lg border border-dashed border-border bg-card py-12 text-center'>
									<KeyRound class='h-8 w-8 text-muted-foreground opacity-60' />
									<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
										{store.getTranslation('developer.playground.no_keys')}
									</Text>
									<ShadButton class='mt-2' asChild variant='outline'>
										<NuxtLink to='/developer/keys'>
											<Text>{store.getTranslation('developer.keys.create')}</Text>
										</NuxtLink>
									</ShadButton>
								</View>
							</If>
						}
					>
						<View class='flex flex-col items-center gap-3 rounded-lg border border-border bg-card py-12 text-center' testID='playground-load-error'>
							<AlertTriangle class='h-8 w-8 text-destructive' />
							<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
								{store.getTranslation('developer.errors.load')}
							</Text>
							<Text class='shrink max-w-md text-sm text-muted-foreground' web={{element: 'p'}}>
								{developer.error}
							</Text>
							<ShadButton
								variant='outline'
								onClick={() => {
									developer.load().catch(() => {});
								}}
							>
								<Text class='shrink min-w-auto'>{store.getTranslation('common.refresh')}</Text>
							</ShadButton>
						</View>
					</If>
				}
			>
				<View class='flex flex-col-reverse gap-4 xl:grid xl:grid-cols-[minmax(0,1fr)_19rem]'>
					<ShadSkeleton class='h-[480px] rounded-lg' />
					<ShadSkeleton class='h-[480px] rounded-lg max-xl:hidden' />
				</View>
			</If>
		</View>
	);
}
