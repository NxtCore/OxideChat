import {View, Text} from 'nsh';
import {each, unref} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {Markup} from '../../ui/html';
import {ShadSkeleton, ShadCard, ShadCardHeader, ShadCardTitle, ShadCardDescription, ShadCardContent, ShadButton} from '../../ui';
import {NuxtLink} from '../../lib/nuxt';
import {AlertCircle, Bot, Globe, Link2Off, Lock, User} from '../../lib/icons';
import CodePreview from '../../components/chat/CodePreview';
import {getSharedChat} from '../../composables/api/shares';
import {useMainStore} from '../../stores';
import type {SharedChatResponse, SharedMessageSnapshot} from '../../../frontend/types/chat';
import {formatDateTime} from '../../utils/format';
import {interactiveUiToMarkdown} from '../../../frontend/utils/interactiveUi';
import {useRoute} from '../../lib/nuxt';
import {useMarkdown} from '../../composables/useMarkdown';
import {useCodeBlockActions} from '../../composables/useCodeBlockActions';
import {computed, ref, watch, onMounted} from '../../lib/vue';
import {withRedirect} from '../../../frontend/utils/redirect';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {
	layout: 'share',
	titleKey: 'chat.share.viewer_badge',
	titleFallback: 'Shared snapshot',
};

export default function PagesShareToken(props: ComponentProps) {
	const route = useRoute();
	const store = useMainStore();
	const {renderComplete} = useMarkdown();
	const {previewData, handleCodeBlockClick, closePreview} = useCodeBlockActions();

	const token = computed(() => String(route.params.token ?? ''));

	const loading = ref(true);
	const status = ref<'ok' | 'auth_required' | 'not_found' | 'error'>('ok');
	const shared = ref<SharedChatResponse | null>(null);

	function renderMessage(message: SharedMessageSnapshot): string {
		return renderComplete(message.interactive_ui ? interactiveUiToMarkdown(message.content, null, store.getTranslation) : message.content);
	}

	async function loadSharedChat() {
		loading.value = true;
		shared.value = null;
		try {
			shared.value = await getSharedChat(token.value);
			status.value = 'ok';
		} catch (e: any) {
			if (e?.statusCode === 401) status.value = 'auth_required';
			else if (e?.statusCode === 404) status.value = 'not_found';
			else status.value = 'error';
		} finally {
			loading.value = false;
		}
	}

	watch(token, loadSharedChat);

	onMounted(loadSharedChat);

	return (
		<View class='shrink min-w-auto block mx-auto w-full max-w-4xl px-4 py-8' testID='shared-chat-page'>
			<If
				when={loading.value}
				else={
					<If
						when={status.value === 'auth_required'}
						else={
							<If
								when={status.value === 'not_found'}
								else={
									<If
										when={status.value === 'error'}
										else={
											<If when={shared.value}>
												<View class='block space-y-6' testID='share-snapshot-content' web={{element: 'article'}}>
													<View class='block border-b border-border pb-4'>
														<View class='mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
															<View class='shrink min-w-auto inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2.5 py-0.5 font-medium text-foreground'>
																<If when={shared.value.visibility === 'public'} else={<Lock class='h-3.5 w-3.5' />}>
																	<Globe class='h-3.5 w-3.5' />
																</If>
																<Text class='shrink min-w-auto'>
																	{shared.value.visibility === 'public'
																		? store.getTranslation('chat.share.visibility_public')
																		: store.getTranslation('chat.share.visibility_authenticated')}
																</Text>
															</View>
															<Text class='shrink min-w-auto'>{'·'}</Text>
															<Text class='shrink min-w-auto' datetime={shared.value.snapshot.captured_at}>
																{formatDateTime(shared.value.snapshot.captured_at)}
															</Text>
														</View>
														<Text
															class='text-2xl font-semibold text-foreground'
															testID='share-snapshot-title'
															role='header'
															accessibilityLevel={1}
														>
															{shared.value.snapshot.title || store.getTranslation('chat.list.new_chat')}
														</Text>
													</View>
													<View class='block space-y-6'>
														<Each of={each(shared.value.snapshot.messages)} key={(message, index) => index}>
															{(message, index) => (
																<View
																	class={cx('flex gap-3', message().role === 'user' ? 'justify-end' : 'justify-start')}
																	testID={`shared-message-${message().role}`}
																>
																	<If when={message().role !== 'user'}>
																		<View class='mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground'>
																			<Bot class='h-4 w-4' />
																		</View>
																	</If>
																	<View
																		class={cx(
																			'shrink min-w-auto block max-w-[85%] rounded-2xl px-4 py-3 text-sm',
																			message().role === 'user'
																				? 'bg-primary text-primary-foreground'
																				: 'border border-border bg-card text-card-foreground'
																		)}
																	>
																		<If when={message().role !== 'user' && message().model_key}>
																			<Text class='mb-1.5 text-xs font-medium text-muted-foreground'>{message().model_key}</Text>
																		</If>
																		<If
																			when={message().role === 'user' && message().content}
																			else={
																				<If when={message().content}>
																					<Markup
																						class='prose prose-sm dark:prose-invert max-w-none break-words'
																						html={renderMessage(message())}
																						onClick={unref(handleCodeBlockClick)}
																					/>
																				</If>
																			}
																		>
																			<Text class={cx('whitespace-pre-wrap break-words')}>{message().content}</Text>
																		</If>
																		<If when={message().image_count > 0 || message().file_names.length > 0}>
																			<View
																				class='block mt-1 space-y-1 text-xs italic opacity-80'
																				testID='shared-message-omitted'
																				web={{element: 'ul'}}
																			>
																				<If when={message().image_count > 0}>
																					<Text web={{element: 'li'}}>
																						{store.getTranslation('chat.share.viewer_images', {
																							count: String(message().image_count),
																						})}
																					</Text>
																				</If>
																				<Each of={each(message().file_names)} key={(name, fileIndex) => fileIndex}>
																					{(name, fileIndex) => (
																						<Text class={cx('break-all')} web={{element: 'li'}}>
																							{store.getTranslation('chat.share.viewer_file', {name: name()})}
																						</Text>
																					)}
																				</Each>
																			</View>
																		</If>
																	</View>
																	<If when={message().role === 'user'}>
																		<View class='mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary'>
																			<User class='h-4 w-4' />
																		</View>
																	</If>
																</View>
															)}
														</Each>
													</View>
												</View>
											</If>
										}
									>
										<View class='block mx-auto max-w-md py-16' testID='share-error' role='alert'>
											<ShadCard>
												<ShadCardHeader class='text-center'>
													<View class='mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive'>
														<AlertCircle class='h-6 w-6' />
													</View>
													<ShadCardTitle>
														<Text>{store.getTranslation('chat.share.viewer_error_title')}</Text>
													</ShadCardTitle>
													<ShadCardDescription>
														<Text>{store.getTranslation('chat.share.viewer_error_desc')}</Text>
													</ShadCardDescription>
												</ShadCardHeader>
												<ShadCardContent class='flex justify-center'>
													<ShadButton testID='share-retry' onClick={loadSharedChat}>
														<Text class='shrink min-w-auto'>{store.getTranslation('chat.stream_error.retry')}</Text>
													</ShadButton>
												</ShadCardContent>
											</ShadCard>
										</View>
									</If>
								}
							>
								<View class='block mx-auto max-w-md py-16' testID='share-not-found'>
									<ShadCard>
										<ShadCardHeader class='text-center'>
											<View class='mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground'>
												<Link2Off class='h-6 w-6' />
											</View>
											<ShadCardTitle>
												<Text>{store.getTranslation('chat.share.viewer_not_found_title')}</Text>
											</ShadCardTitle>
											<ShadCardDescription>
												<Text>{store.getTranslation('chat.share.viewer_not_found_desc')}</Text>
											</ShadCardDescription>
										</ShadCardHeader>
									</ShadCard>
								</View>
							</If>
						}
					>
						<View class='block mx-auto max-w-md py-16' testID='share-auth-required'>
							<ShadCard>
								<ShadCardHeader class='text-center'>
									<View class='mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary'>
										<Lock class='h-6 w-6' />
									</View>
									<ShadCardTitle>
										<Text>{store.getTranslation('chat.share.viewer_auth_required_title')}</Text>
									</ShadCardTitle>
									<ShadCardDescription>
										<Text>{store.getTranslation('chat.share.viewer_auth_required_desc')}</Text>
									</ShadCardDescription>
								</ShadCardHeader>
								<ShadCardContent class='flex justify-center'>
									<ShadButton asChild testID='share-sign-in-btn'>
										<NuxtLink to={withRedirect('/auth/login', route.path)}>
											<Text>{store.getTranslation('chat.share.viewer_sign_in')}</Text>
										</NuxtLink>
									</ShadButton>
								</ShadCardContent>
							</ShadCard>
						</View>
					</If>
				}
			>
				<View class='block space-y-4'>
					<ShadSkeleton class='h-8 w-1/3' />
					<Each of={each(3)} key={i => i}>
						{i => (
							<View class='flex gap-3'>
								<ShadSkeleton class='h-8 w-8 rounded-full' />
								<View class='min-w-auto block flex-1 space-y-2'>
									<ShadSkeleton class='h-4 w-1/4' />
									<ShadSkeleton class='h-20 rounded-xl' />
								</View>
							</View>
						)}
					</Each>
				</View>
			</If>
			<If when={unref(previewData)}>
				<CodePreview code={unref(previewData).code} language={unref(previewData).language} isOpen onClose={unref(closePreview)} />
			</If>
		</View>
	);
}
