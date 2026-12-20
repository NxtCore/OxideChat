<template>
	<div class="bg-muted flex min-h-svh flex-col items-center justify-center gap-6 p-6 md:p-10">
		<div class="flex w-full max-w-md flex-col gap-6">
			<ShadCard>
				<ShadCardHeader class="text-center">
					<ShadCardTitle as="h1" class="text-xl">{{ store.getTranslation('auth.login.title') }}</ShadCardTitle>
					<ShadCardDescription>{{ store.getTranslation('auth.login.description') }}</ShadCardDescription>
				</ShadCardHeader>
				<ShadCardContent>
					<form @submit.prevent="handleLogin" class="flex flex-col gap-6">
						<AuthOAuthButtons />

						<div v-if="store.base?.oauth_providers.length > 0" class="relative flex items-center">
							<div class="flex-1 border-t border-border"></div>
							<span class="bg-card px-4 text-xs text-muted-foreground">{{ store.getTranslation('auth.login.or_continue') }}</span>
							<div class="flex-1 border-t border-border"></div>
						</div>

						<p v-if="formError" role="alert" aria-live="assertive" class="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
							{{ formError }}
						</p>

						<div class="flex flex-col gap-4">
							<ShadFormField id="email" :invalid="Boolean(formError)" class="flex flex-col gap-2">
								<ShadLabel>{{ store.getTranslation('auth.login.email') }}</ShadLabel>
								<ShadInput name="email" autocomplete="username" v-model="form.email" type="email" placeholder="m@example.com" required />
							</ShadFormField>
							<ShadFormField id="password" :invalid="Boolean(formError)" class="flex flex-col gap-2">
								<div class="flex items-center">
									<ShadLabel>{{ store.getTranslation('auth.login.password') }}</ShadLabel>
								</div>
								<ShadInput name="password" autocomplete="current-password" v-model="form.password" type="password" required />
							</ShadFormField>
						</div>

						<div class="flex flex-col gap-4">
							<ShadButton type="submit" class="w-full" :disabled="loading">
								<Loader2 v-if="loading" class="h-4 w-4 animate-spin" aria-hidden="true" />
								{{ loading ? store.getTranslation('auth.login.submitting') : store.getTranslation('auth.login.submit') }}
							</ShadButton>
							<p v-if="store.base?.registration.enabled" class="text-center text-sm text-muted-foreground" data-testid="login-register-link">
								{{ store.getTranslation('auth.login.no_account') }}
								<NuxtLink to="/auth/register" class="underline underline-offset-4 hover:text-primary">{{
									store.getTranslation('auth.login.sign_up')
								}}</NuxtLink>
							</p>
						</div>
					</form>
				</ShadCardContent>
			</ShadCard>
		</div>
	</div>
</template>

<script setup lang="ts">
import {Loader2} from 'lucide-vue-next';
import {useMainStore} from '@/stores';

definePageMeta({
	titleKey: 'auth.login.title',
	titleFallback: 'Sign In',
});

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
		const redirect = typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/') && !route.query.redirect.startsWith('//') ? route.query.redirect : '/';
		router.push(redirect);
	} catch (e: any) {
		if (isServerUnreachable(e)) {
			formError.value = 'Server is starting up, please wait…';
		} else {
			formError.value = e.message || store.getTranslation('auth.errors.invalid_email_or_password');
		}
		nextTick(() => document.getElementById('email')?.focus());
	} finally {
		loading.value = false;
	}
}
</script>
