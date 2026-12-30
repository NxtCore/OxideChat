import {View, Text} from 'nsh';
import {useEmit, each, css} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import type {FetchedTheme} from '../../../legacy/types/chat';
import {extractThemeColors} from '../../lib/theme-utils';
import {useMainStore} from '../../stores';
import {Trash2, AlertCircle} from '../../lib/icons';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ThemesThemeCard(
	props: {
		theme: FetchedTheme;
		isSelected: boolean;
		mode: 'light' | 'dark';
		canDelete?: boolean;
	} & ComponentProps
) {
	const store = useMainStore();

	const emit = useEmit(props);

	const name = computed(() => props.theme.name || store.getTranslation('settings.appearance.custom_theme'));
	const colors = computed(() => {
		if (props.theme.error) return [];
		return extractThemeColors(props.theme.preset.cssVars, props.mode);
	});

	return (
		<View
			class={cx(
				'border-border shrink min-w-auto block relative group rounded-lg border-2 transition-all hover:shadow-md focus-within:ring-2 focus-within:ring-ring',
				{'border-primary bg-primary/5': props.isSelected, 'border-border hover:border-primary/50': !props.isSelected, 'opacity-60': props.theme.error},
				props.class
			)}
		>
			<HtmlButton
				class='block w-full cursor-pointer rounded-md p-3 text-left focus-visible:outline-none'
				type='button'
				onClick={() => {
					emit('select');
				}}
				accessibilityState={{pressed: props.isSelected}}
			>
				<View class='mb-2 flex items-center justify-between pr-7'>
					<Text class='shrink truncate text-sm font-medium'>{name.value}</Text>
					<If when={props.theme.error}>
						<AlertCircle class='h-4 w-4 text-destructive' accessibilityElementsHidden />
					</If>
				</View>
				<If
					when={props.theme.error}
					else={
						<View class='flex gap-1' accessibilityElementsHidden>
							<Each of={each(colors.value)} key={(color, index) => index}>
								{(color, index) => <View class='shrink block h-6 w-6 rounded-md border border-border/50' style={css({backgroundColor: color()})} />}
							</Each>
						</View>
					}
				>
					<Text class='truncate text-xs text-destructive'>{store.getTranslation('settings.appearance.theme_load_failed')}</Text>
				</If>
			</HtmlButton>
			<If when={props.canDelete}>
				<HtmlButton
					class='absolute top-2 right-2 z-10 inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded opacity-0 transition-opacity pointer-coarse:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
					type='button'
					accessibilityLabel={`${store.getTranslation('common.delete')} ${name.value}`}
					onClick={() => {
						emit('delete');
					}}
				>
					<Trash2 class='h-3.5 w-3.5 text-destructive' accessibilityElementsHidden />
				</HtmlButton>
			</If>
		</View>
	);
}
