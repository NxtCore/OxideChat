import {cx} from '../../lib/utils';
import {View, Text} from 'nsh';
import {ShadCard, ShadCardHeader, ShadCardTitle, ShadCardDescription, ShadCardContent, ShadButton} from '../../ui';
import {AlertCircle} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useRoute, navigateTo} from '../../lib/nuxt';
import {computed} from '../../lib/vue';
import {withRedirect} from '../../../frontend/utils/redirect';
import type {ComponentProps} from '../../lib/vue';
import {screenHeight} from '../../lib/screen';

export const meta: any = {
	titleKey: 'auth.errors.unknown_error_title',
	titleFallback: 'Authentication Error',
};

export default function PagesAuthError(props: ComponentProps) {
	const store = useMainStore();
	const route = useRoute();

	// Get error code from query params
	const errorCode = computed(() => {
		return (route.query.code as string) || 'unknown';
	});

	// Map error codes to i18n keys for titles
	const errorTitle = computed(() => {
		const titleKeys: Record<string, string> = {
			oauth_state_mismatch: 'auth.errors.oauth_state_mismatch_title',
			oauth_token_error: 'auth.errors.oauth_token_error_title',
			oauth_email_not_verified: 'auth.errors.oauth_email_not_verified_title',
			oauth_registration_closed: 'auth.errors.oauth_registration_closed_title',
			account_disabled: 'auth.errors.account_disabled_title',
			oauth_user_info_error: 'auth.errors.oauth_user_info_error_title',
			unknown: 'auth.errors.unknown_error_title',
		};
		return store.getTranslation(titleKeys[errorCode.value] || titleKeys.unknown);
	});

	// Map error codes to i18n keys for descriptions
	const errorDescription = computed(() => {
		const descKeys: Record<string, string> = {
			oauth_state_mismatch: 'auth.errors.oauth_state_mismatch',
			oauth_token_error: 'auth.errors.oauth_token_error',
			oauth_email_not_verified: 'auth.errors.oauth_email_not_verified',
			oauth_registration_closed: 'auth.errors.oauth_registration_closed',
			account_disabled: 'auth.errors.account_disabled',
			oauth_user_info_error: 'auth.errors.oauth_user_info_error',
			unknown: 'auth.errors.unknown_error',
		};
		return store.getTranslation(descKeys[errorCode.value] || descKeys.unknown);
	});

	return (
		<View style={{minHeight: screenHeight()}} class={cx('shrink min-w-auto bg-muted flex min-h-svh flex-col items-center justify-center gap-6 p-6 md:p-10')}>
			<View class='shrink flex w-full max-w-md flex-col gap-6'>
				<ShadCard>
					<ShadCardHeader class='text-center'>
						<View class='mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10'>
							<AlertCircle class='h-6 w-6 text-destructive' accessibilityElementsHidden />
						</View>
						<ShadCardTitle class='text-xl' as='h1'>
							<Text>{errorTitle.value}</Text>
						</ShadCardTitle>
						<ShadCardDescription>
							<Text>{errorDescription.value}</Text>
						</ShadCardDescription>
					</ShadCardHeader>
					<ShadCardContent>
						<View class='flex flex-col gap-4'>
							<View class='shrink flex flex-col gap-2'>
								<ShadButton
									class='w-full'
									onClick={() => {
										navigateTo(withRedirect('/auth/login', route.query.redirect));
									}}
								>
									<Text class='shrink min-w-auto'>{store.getTranslation('auth.errors.back_to_login')}</Text>
								</ShadButton>
								<ShadButton
									class='w-full'
									variant='outline'
									onClick={() => {
										navigateTo('/');
									}}
								>
									<Text class='shrink min-w-auto'>{store.getTranslation('auth.errors.go_home')}</Text>
								</ShadButton>
							</View>
						</View>
					</ShadCardContent>
				</ShadCard>
			</View>
		</View>
	);
}
