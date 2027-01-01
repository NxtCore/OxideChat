import {View, Text} from 'nsh';
import {HtmlImg} from '../ui/html';
import {ShadButton} from '../ui';
import {useMainStore} from '../stores';
import {office} from '../lib/office';
import {screenHeight} from '../lib/screen';
import {ref} from '../lib/vue';

export default function OfficeSignIn() {
	const store = useMainStore();
	const failed = ref(false);

	async function signIn() {
		failed.value = false;
		try {
			await office()?.signIn();
		} catch {
			failed.value = true;
		}
	}

	return (
		<View style={{minHeight: screenHeight()}} class='flex flex-col items-center justify-center gap-4 p-6' testID='office-sign-in'>
			<HtmlImg class='size-10 object-contain' src={store.appIcon} alt='' />
			<Text class='text-center text-lg font-semibold' role='header' accessibilityLevel={1}>
				{store.appName}
			</Text>
			<Text class='text-center text-sm text-muted-foreground'>{store.getTranslation('office.sign_in.description')}</Text>
			<If when={failed.value}>
				<Text class='text-center text-sm text-destructive' role='alert'>
					{store.getTranslation('office.sign_in.failed')}
				</Text>
			</If>
			<ShadButton testID='office-sign-in-button' onClick={signIn}>
				<Text>{store.getTranslation('auth.login.submit')}</Text>
			</ShadButton>
		</View>
	);
}
