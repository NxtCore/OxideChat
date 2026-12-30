import {window, document} from '../../lib/browser';
import {View, Text} from 'nsh';
import {cx} from '../../lib/utils';
import {dom, ResizeObserver} from '../../lib/dom';
import {ShadButton, ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadDialogFooter} from '../../ui';
import {Loader2} from '../../lib/icons';
import {useMainStore} from '../../stores';
import type {SettingsForm} from '../../composables/useSettingsForm';
import {ref, watch, nextTick, onMounted, onBeforeUnmount} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function SettingsSaveBar(props: {form: SettingsForm} & ComponentProps) {
	const store = useMainStore();
	const barEl = ref<HTMLElement | null>(null);
	let resizeObserver: ResizeObserver | null = null;

	function syncScrollPadding() {
		if (typeof window === 'undefined') return;
		const root = document.documentElement;
		if (!props.form.isDirty) {
			root.style.removeProperty('scroll-padding-bottom');
			root.style.removeProperty('--save-bar-scroll-offset');
			return;
		}
		const measuredHeight = barEl.value?.getBoundingClientRect().height;
		if (measuredHeight && measuredHeight > 0) {
			root.style.setProperty('--save-bar-scroll-offset', `${Math.ceil(measuredHeight + 28)}px`);
		}
		if (window.innerWidth < 1024) {
			root.style.scrollPaddingBottom = 'var(--save-bar-scroll-offset, 5.5rem)';
		} else {
			root.style.removeProperty('scroll-padding-bottom');
		}
	}

	watch(
		() => props.form.isDirty,
		() => {
			nextTick(() => syncScrollPadding());
		},
		{immediate: true}
	);

	watch(barEl, el => {
		resizeObserver?.disconnect();
		resizeObserver = null;
		if (el && typeof ResizeObserver !== 'undefined') {
			resizeObserver = new ResizeObserver(() => syncScrollPadding());
			resizeObserver.observe(el);
		}
		syncScrollPadding();
	});

	function saveOnShortcut(event: KeyboardEvent) {
		if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's' || !props.form.isDirty) return;
		event.preventDefault();
		if (!document.querySelector('[role="dialog"]')) props.form.save();
	}

	onMounted(() => {
		window.addEventListener('keydown', saveOnShortcut);
		window.addEventListener('resize', syncScrollPadding);
		syncScrollPadding();
	});

	onBeforeUnmount(() => {
		window.removeEventListener('keydown', saveOnShortcut);
		window.removeEventListener('resize', syncScrollPadding);
		resizeObserver?.disconnect();
		if (typeof document !== 'undefined') {
			document.documentElement.style.removeProperty('scroll-padding-bottom');
			document.documentElement.style.removeProperty('--save-bar-scroll-offset');
		}
	});

	return (
		<>
			<If when={props.form.isDirty}>
				<View
					class={cx(
						'z-20 flex items-center justify-between gap-3 rounded-lg border border-border bg-popover px-4 py-2.5 text-popover-foreground shadow-lg max-lg:fixed max-lg:inset-x-3 max-lg:bottom-3 lg:sticky lg:bottom-3 lg:mt-6 lg:mb-3'
					)}
					ref={(el: any) => {
						barEl.value = dom(el);
					}}
					testID='settings-save-bar'
					role='region'
					accessibilityLabel={store.getTranslation('settings.save_bar.message')}
				>
					<Text class='shrink min-w-0 text-sm font-medium'>{store.getTranslation('settings.save_bar.message')}</Text>
					<View class='min-w-auto flex shrink-0 items-center gap-2'>
						<ShadButton
							variant='ghost'
							size='sm'
							disabled={props.form.saving}
							testID='settings-save-bar-reset'
							onClick={() => {
								props.form.reset();
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('settings.save_bar.reset')}</Text>
						</ShadButton>
						<ShadButton
							size='sm'
							disabled={props.form.saving}
							testID='settings-save-bar-save'
							onClick={() => {
								props.form.save();
							}}
						>
							<If when={props.form.saving}>
								<Loader2 class='h-4 w-4 animate-spin' />
							</If>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
						</ShadButton>
					</View>
				</View>
			</If>
			<ShadDialog open={props.form.leavePromptOpen} onUpdateOpen={open => !open && props.form.answerLeave(false)}>
				<ShadDialogContent class='sm:max-w-md'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('settings.save_bar.leave_title')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{store.getTranslation('settings.save_bar.leave_description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							testID='settings-leave-keep'
							onClick={() => {
								props.form.answerLeave(false);
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('settings.save_bar.keep_editing')}</Text>
						</ShadButton>
						<ShadButton
							variant='destructive'
							testID='settings-leave-discard'
							onClick={() => {
								props.form.answerLeave(true);
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('settings.save_bar.discard')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</>
	);
}
