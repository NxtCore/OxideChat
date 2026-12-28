<template>
	<div class="flex min-h-screen items-center justify-center bg-background p-4">
		<div class="flex w-full max-w-md flex-col gap-6">
			<ShadCard>
				<ShadCardHeader class="text-center">
					<ShadCardTitle as="h1" class="text-xl">{{ store.getTranslation('auth.register.title') }}</ShadCardTitle>
					<ShadCardDescription>{{ store.getTranslation('auth.register.description') }}</ShadCardDescription>
				</ShadCardHeader>
				<ShadCardContent>
					<form @submit.prevent="handleRegister" class="flex flex-col gap-6">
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
							<ShadFormField id="email" class="flex flex-col gap-2">
								<ShadLabel>{{ store.getTranslation('auth.login.email') }}</ShadLabel>
								<ShadInput name="email" autocomplete="email" v-model="form.email" type="email" placeholder="m@example.com" required />
							</ShadFormField>
							<ShadFormField id="username" class="flex flex-col gap-2">
								<ShadLabel>{{ store.getTranslation('auth.register.username') }}</ShadLabel>
								<ShadInput name="username" autocomplete="username" v-model="form.username" type="text" placeholder="yourname" required />
							</ShadFormField>
							<ShadFormField id="password" :error="fieldErrors.password" class="flex flex-col gap-2">
								<ShadLabel>{{ store.getTranslation('auth.login.password') }}</ShadLabel>
								<ShadInput
									name="password"
									autocomplete="new-password"
									v-model="form.password"
									type="password"
									:placeholder="store.getTranslation('auth.register.password_requirements')"
									required
								/>
								<PasswordStrengthIndicator ref="passwordStrength" :password="form.password" />
							</ShadFormField>
							<ShadFormField id="confirmPassword" :error="fieldErrors.confirmPassword" class="flex flex-col gap-2">
								<ShadLabel>{{ store.getTranslation('auth.register.confirm_password') }}</ShadLabel>
								<ShadInput name="confirmPassword" autocomplete="new-password" v-model="form.confirmPassword" type="password" required />
							</ShadFormField>
						</div>

						<div class="flex flex-col gap-4">
							<ShadButton type="submit" class="w-full" :disabled="loading">
								<Loader2 v-if="loading" class="h-4 w-4 animate-spin" aria-hidden="true" />
								{{ loading ? store.getTranslation('auth.register.submitting') : store.getTranslation('auth.register.submit') }}
							</ShadButton>
							<p class="text-center text-sm text-muted-foreground">
								{{ store.getTranslation('auth.register.have_account') }}
								<NuxtLink :to="withRedirect('/auth/login', route.query.redirect)" class="underline underline-offset-4 hover:text-primary">{{
									store.getTranslation('auth.register.sign_in')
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
	titleKey: 'auth.register.title',
	titleFallback: 'Register',
});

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
</script>
