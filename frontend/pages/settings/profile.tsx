import {View, Text} from 'nsh';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import SettingsPage from '../../components/settings/SettingsPage';
import {Copy} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.profile', titleFallback: 'Profile'};

export default function PagesSettingsProfile(props: ComponentProps) {
	const store = useMainStore();

	const userInitials = computed(() => {
		const username = store.auth.user?.username || 'U';
		return username.slice(0, 2).toUpperCase();
	});

	return (
		<SettingsPage title={store.getTranslation('settings.profile.title')} description={store.getTranslation('settings.profile.description')}>
			<View class='block rounded-lg border border-border bg-card p-6' testID='profile-card'>
				<View class='flex items-start gap-6 mb-6'>
					<View class='shrink h-20 w-20 rounded-lg bg-primary flex items-center justify-center'>
						<Text class='shrink min-w-auto text-2xl font-semibold text-primary-foreground'>{userInitials.value}</Text>
					</View>
				</View>
				<View class='flex items-center gap-3 py-4 border-t border-border'>
					<View class='flex-1 min-w-0 block'>
						<Text class='min-h-6 pt-0.5'>
							<Text class='text-sm text-muted-foreground'>{store.getTranslation('settings.profile.name')}</Text>
						</Text>
						<Text class={cx('text-foreground font-medium wrap-anywhere')} web={{element: 'p'}}>
							{store.auth.user?.username}
						</Text>
					</View>
					<HtmlButton
						class='shrink-0 inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors'
						type='button'
						accessibilityLabel={`${store.getTranslation('common.copy')} ${store.getTranslation('settings.profile.name')}`}
						onClick={() => {
							store.copyToClipboard(store.auth.user?.username as string);
						}}
					>
						<Copy class='h-4 w-4' accessibilityElementsHidden />
					</HtmlButton>
				</View>
				<View class='flex items-center gap-3 py-4 border-t border-border'>
					<View class='flex-1 min-w-0 block'>
						<Text class='min-h-6 pt-0.5'>
							<Text class='text-sm text-muted-foreground'>{store.getTranslation('settings.profile.email')}</Text>
						</Text>
						<Text class={cx('text-foreground font-medium wrap-anywhere')} web={{element: 'p'}}>
							{store.auth.user?.email}
						</Text>
					</View>
					<HtmlButton
						class='shrink-0 inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors'
						type='button'
						accessibilityLabel={`${store.getTranslation('common.copy')} ${store.getTranslation('settings.profile.email')}`}
						onClick={() => {
							store.copyToClipboard(store.auth.user?.email as string);
						}}
					>
						<Copy class='h-4 w-4' accessibilityElementsHidden />
					</HtmlButton>
				</View>
				<View class='flex items-center gap-3 py-4 border-t border-border'>
					<View class='flex-1 min-w-0 block'>
						<Text class='min-h-6 pt-0.5'>
							<Text class='text-sm text-muted-foreground'>{store.getTranslation('settings.profile.user_id')}</Text>
						</Text>
						<Text class={cx('text-foreground font-mono text-sm wrap-anywhere')} web={{element: 'p'}}>
							{store.auth.user?.id}
						</Text>
					</View>
					<HtmlButton
						class='shrink-0 inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors'
						type='button'
						accessibilityLabel={`${store.getTranslation('common.copy')} ${store.getTranslation('settings.profile.user_id')}`}
						onClick={() => {
							store.copyToClipboard(store.auth.user?.id as string);
						}}
					>
						<Copy class='h-4 w-4' accessibilityElementsHidden />
					</HtmlButton>
				</View>
			</View>
		</SettingsPage>
	);
}
