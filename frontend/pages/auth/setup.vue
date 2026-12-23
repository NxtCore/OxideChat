<template>
	<div class="flex min-h-screen items-center justify-center bg-background p-4">
		<div class="flex w-full max-w-md flex-col gap-6">
			<ShadCard>
				<ShadCardHeader class="text-center">
					<ShadCardTitle as="h1" class="text-xl">{{ store.getTranslation('auth.setup.title') }}</ShadCardTitle>
					<ShadCardDescription>{{ store.getTranslation('auth.setup.description') }}</ShadCardDescription>
				</ShadCardHeader>
				<ShadCardContent>
					<form @submit.prevent="handleSetup" class="flex flex-col gap-6">
						<p v-if="formError" role="alert" aria-live="assertive" class="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
							{{ formError }}
						</p>

						<div class="flex flex-col gap-4">
							<ShadFormField id="email" class="flex flex-col gap-2">
								<ShadLabel>{{ store.getTranslation('auth.login.email') }}</ShadLabel>
								<ShadInput name="email" autocomplete="email" v-model="form.email" type="email" placeholder="admin@example.com" required />
							</ShadFormField>
							<ShadFormField id="username" class="flex flex-col gap-2">
								<ShadLabel>{{ store.getTranslation('auth.register.username') }}</ShadLabel>
								<ShadInput name="username" autocomplete="username" v-model="form.username" type="text" placeholder="admin" required />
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

						<ShadButton type="submit" class="w-full" :disabled="loading">
							<Loader2 v-if="loading" class="h-4 w-4 animate-spin" aria-hidden="true" />
							{{ loading ? store.getTranslation('auth.register.submitting') : store.getTranslation('auth.setup.submit') }}
						</ShadButton>
					</form>
				</ShadCardContent>
			</ShadCard>

			<p class="px-6 text-center text-xs text-muted-foreground">{{ store.getTranslation('auth.setup.one_time_tip') }}</p>
		</div>
	</div>
</template>

<script setup lang="ts">
import {Loader2} from 'lucide-vue-next';
import {useMainStore} from '@/stores';

definePageMeta({
	titleKey: 'auth.setup.title',
	titleFallback: 'Setup',
});

const store = useMainStore();
const router = useRouter();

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
const passwordStrength = ref<{isValid: boolean} | null>(null);

async function handleSetup() {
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
		await store.setup(form.value.email, form.value.username, form.value.password);
		router.push('/settings/providers/new');
	} catch (e: any) {
		formError.value = e.message || store.getTranslation('auth.errors.internal_error');
	} finally {
		loading.value = false;
	}
}
</script>
