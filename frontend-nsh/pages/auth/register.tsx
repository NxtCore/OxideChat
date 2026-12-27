import {cx} from '../../lib/utils';
import {document} from '../../lib/browser';
import {View, Text} from 'nsh';
import {dom} from '../../lib/dom';
import {HtmlForm} from '../../ui/html';
import AuthOAuthButtons from '../../components/auth/OAuthButtons';
import PasswordStrengthIndicator from '../../components/PasswordStrengthIndicator';
import {ShadCard, ShadCardHeader, ShadCardTitle, ShadCardDescription, ShadCardContent, ShadFormField, ShadLabel, ShadInput, ShadButton} from '../../ui';
import {NuxtLink} from '../../lib/nuxt';
import {Loader2} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useRouter, useRoute} from '../../lib/nuxt';
import {ref, watchEffect, nextTick} from '../../lib/vue';
import {withRedirect, safeRedirect} from '../../../frontend/utils/redirect';
import type {ComponentProps} from '../../lib/vue';
import {screenHeight} from '../../lib/screen';

export const meta: any = {
	titleKey: 'auth.register.title',
	titleFallback: 'Register',
};

export default function PagesAuthRegister(props: ComponentProps) {
	const store = useMainStore();
	const router = useRouter();
	const route = useRoute();

	const form = ref({
		email: '',
		username: '',
		password: '',
		confirmPassword: '',
	});

	const loading = ref(false);
	const formError = ref('');
	const fieldErrors = ref({
		password: '',
		confirmPassword: '',
	});

	watchEffect(() => {
		if (store.base && !store.base.registration.enabled) router.replace(withRedirect('/auth/login', route.query.redirect));
	});

	const passwordStrength = ref<{isValid: boolean} | null>(null);

	async function handleRegister() {
		formError.value = '';
		fieldErrors.value = {password: '', confirmPassword: ''};

		if (form.value.password !== form.value.confirmPassword) {
			fieldErrors.value.confirmPassword = store.getTranslation('auth.register.passwords_mismatch');
			nextTick(() => document.getElementById('confirmPassword')?.focus());
			return;
		}

		if (!passwordStrength.value?.isValid) {
			fieldErrors.value.password = store.getTranslation('auth.errors.password_requirements_not_met');
			nextTick(() => document.getElementById('password')?.focus());
			return;
		}

		loading.value = true;

		try {
			await store.register(form.value.email, form.value.username, form.value.password);
			router.push(safeRedirect(route.query.redirect));
		} catch (e: any) {
			formError.value = e.message || store.getTranslation('auth.errors.internal_error');
		} finally {
			loading.value = false;
		}
	}

	return (
		<View style={{minHeight: screenHeight()}} class={cx('shrink min-w-auto flex min-h-screen items-center justify-center bg-background p-4')}>
			<View class='shrink flex w-full max-w-md flex-col gap-6'>
				<ShadCard>
					<ShadCardHeader class='text-center'>
						<ShadCardTitle class='text-xl' as='h1'>
							<Text>{store.getTranslation('auth.register.title')}</Text>
						</ShadCardTitle>
						<ShadCardDescription>
							<Text>{store.getTranslation('auth.register.description')}</Text>
						</ShadCardDescription>
					</ShadCardHeader>
					<ShadCardContent>
						<HtmlForm class='flex flex-col gap-6' onSubmit={handleRegister}>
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
								<ShadFormField class='flex flex-col gap-2' id='email'>
									<ShadLabel>
										<Text class='shrink min-w-auto'>{store.getTranslation('auth.login.email')}</Text>
									</ShadLabel>
									<ShadInput
										name='email'
										autocomplete='email'
										modelValue={form.value.email}
										onUpdateModelValue={($value: any) => {
											form.value.email = $value;
										}}
										type='email'
										placeholder='m@example.com'
										required
									/>
								</ShadFormField>
								<ShadFormField class='flex flex-col gap-2' id='username'>
									<ShadLabel>
										<Text class='shrink min-w-auto'>{store.getTranslation('auth.register.username')}</Text>
									</ShadLabel>
									<ShadInput
										name='username'
										autocomplete='username'
										modelValue={form.value.username}
										onUpdateModelValue={($value: any) => {
											form.value.username = $value;
										}}
										type='text'
										placeholder='yourname'
										required
									/>
								</ShadFormField>
								<ShadFormField class='flex flex-col gap-2' id='password' error={fieldErrors.value.password}>
									<ShadLabel>
										<Text class='shrink min-w-auto'>{store.getTranslation('auth.login.password')}</Text>
									</ShadLabel>
									<ShadInput
										name='password'
										autocomplete='new-password'
										modelValue={form.value.password}
										onUpdateModelValue={($value: any) => {
											form.value.password = $value;
										}}
										type='password'
										placeholder={store.getTranslation('auth.register.password_requirements')}
										required
									/>
									<PasswordStrengthIndicator
										ref={(el: any) => {
											passwordStrength.value = dom(el);
										}}
										password={form.value.password}
									/>
								</ShadFormField>
								<ShadFormField class='flex flex-col gap-2' id='confirmPassword' error={fieldErrors.value.confirmPassword}>
									<ShadLabel>
										<Text class='shrink min-w-auto'>{store.getTranslation('auth.register.confirm_password')}</Text>
									</ShadLabel>
									<ShadInput
										name='confirmPassword'
										autocomplete='new-password'
										modelValue={form.value.confirmPassword}
										onUpdateModelValue={($value: any) => {
											form.value.confirmPassword = $value;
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
										{loading.value ? store.getTranslation('auth.register.submitting') : store.getTranslation('auth.register.submit')}
									</Text>
								</ShadButton>
								<View class='shrink block text-center text-sm text-muted-foreground' web={{element: 'p'}}>
									<Text>
										{store.getTranslation('auth.register.have_account')}{' '}
										<NuxtLink class='underline underline-offset-4 hover:text-primary' to={withRedirect('/auth/login', route.query.redirect)} inline>
											<Text>{store.getTranslation('auth.register.sign_in')}</Text>
										</NuxtLink>
									</Text>
								</View>
							</View>
						</HtmlForm>
					</ShadCardContent>
				</ShadCard>
			</View>
		</View>
	);
}
