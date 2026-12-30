import {cx} from '../../lib/utils';
import {document, native} from '../../lib/browser';
import {changeServer} from '../../lib/change-server';
import {appText} from '../../lib/app-text';
import {View, Text} from 'nsh';
import {HtmlButton, HtmlForm} from '../../ui/html';
import AuthOAuthButtons from '../../components/auth/OAuthButtons';
import {ShadCard, ShadCardHeader, ShadCardTitle, ShadCardDescription, ShadCardContent, ShadFormField, ShadLabel, ShadInput, ShadButton} from '../../ui';
import {NuxtLink} from '../../lib/nuxt';
import {Loader2} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useRouter, useRoute} from '../../lib/nuxt';
import {ref, nextTick} from '../../lib/vue';
import {safeRedirect, withRedirect} from '../../../legacy/utils/redirect';
import {isServerUnreachable} from '../../../legacy/utils/error';
import type {ComponentProps} from '../../lib/vue';
import {screenHeight} from '../../lib/screen';

export const meta: any = {
	titleKey: 'auth.login.title',
	titleFallback: 'Sign In',
};

export default function PagesAuthLogin(props: ComponentProps) {
	const store = useMainStore();
	const router = useRouter();
	const route = useRoute();

	const form = ref({
		email: '',
		password: '',
	});

	const loading = ref(false);
	const formError = ref('');

	async function handleLogin() {
		loading.value = true;
		formError.value = '';

		try {
			await store.login(form.value.email, form.value.password);
			router.push(safeRedirect(route.query.redirect));
		} catch (e: any) {
			if (isServerUnreachable(e)) {
				formError.value = store.getTranslation('auth.errors.internal_error');
			} else {
				formError.value = e.message || store.getTranslation('auth.errors.invalid_email_or_password');
			}
			nextTick(() => document.getElementById('email')?.focus());
		} finally {
			loading.value = false;
		}
	}

	return (
		<View style={{minHeight: screenHeight()}} class={cx('shrink min-w-auto bg-muted flex min-h-svh flex-col items-center justify-center gap-6 p-6 md:p-10')}>
			<View class='shrink flex w-full max-w-md flex-col gap-6'>
				<ShadCard>
					<ShadCardHeader class='text-center'>
						<ShadCardTitle class='text-xl' as='h1'>
							<Text>{store.getTranslation('auth.login.title')}</Text>
						</ShadCardTitle>
						<ShadCardDescription>
							<Text>{store.getTranslation('auth.login.description')}</Text>
						</ShadCardDescription>
					</ShadCardHeader>
					<ShadCardContent>
						<HtmlForm class='flex flex-col gap-6' onSubmit={handleLogin}>
							<AuthOAuthButtons />
							<If when={store.base?.oauth_providers.length > 0}>
								<View class='shrink relative flex items-center'>
									<View class='min-w-auto block flex-1 border-t border-border' />
									<Text class='shrink min-w-auto bg-card px-4 text-xs text-muted-foreground'>{store.getTranslation('auth.login.or_continue')}</Text>
									<View class='min-w-auto block flex-1 border-t border-border' />
								</View>
							</If>
							<If when={formError.value}>
								<Text
									class='shrink rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive'
									role='alert'
									accessibilityLiveRegion='assertive'
									web={{element: 'p'}}
								>
									{formError.value}
								</Text>
							</If>
							<View class='shrink flex flex-col gap-4'>
								<ShadFormField class='flex flex-col gap-2' id='email' invalid={Boolean(formError.value)}>
									<ShadLabel>
										<Text class='shrink min-w-auto'>{store.getTranslation('auth.login.email')}</Text>
									</ShadLabel>
									<ShadInput
										name='email'
										autocomplete='username'
										modelValue={form.value.email}
										onUpdateModelValue={($value: any) => {
											form.value.email = $value;
										}}
										type='email'
										placeholder='m@example.com'
										required
									/>
								</ShadFormField>
								<ShadFormField class='flex flex-col gap-2' id='password' invalid={Boolean(formError.value)}>
									<View class='flex items-center'>
										<ShadLabel>
											<Text class='shrink min-w-auto'>{store.getTranslation('auth.login.password')}</Text>
										</ShadLabel>
									</View>
									<ShadInput
										name='password'
										autocomplete='current-password'
										modelValue={form.value.password}
										onUpdateModelValue={($value: any) => {
											form.value.password = $value;
										}}
										type='password'
										required
									/>
								</ShadFormField>
							</View>
							<View class='shrink flex flex-col gap-4'>
								<ShadButton class='w-full' type='submit' disabled={loading.value}>
									<If when={loading.value}>
										<Loader2 class='h-4 w-4 animate-spin' accessibilityElementsHidden />
									</If>
									<Text class='shrink min-w-auto'>
										{loading.value ? store.getTranslation('auth.login.submitting') : store.getTranslation('auth.login.submit')}
									</Text>
								</ShadButton>
								<If when={store.base?.registration.enabled}>
									<View class='shrink block text-center text-sm text-muted-foreground' testID='login-register-link' web={{element: 'p'}}>
										<Text>
											{store.getTranslation('auth.login.no_account')}{' '}
											<NuxtLink
												class='underline underline-offset-4 hover:text-primary'
												to={withRedirect('/auth/register', route.query.redirect)}
												inline
											>
												<Text>{store.getTranslation('auth.login.sign_up')}</Text>
											</NuxtLink>
										</Text>
									</View>
								</If>
							</View>
						</HtmlForm>
					</ShadCardContent>
				</ShadCard>
				<If when={native}>
					<HtmlButton
						class='shrink self-center rounded-md px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
						type='button'
						testID='change-server'
						onClick={changeServer}
					>
						<Text>{appText('change')}</Text>
					</HtmlButton>
				</If>
			</View>
		</View>
	);
}
