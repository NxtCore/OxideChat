import {View, Text} from 'nsh';
import {useModel, each} from '../../lib/vue';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription} from '../../ui';
import {useMainStore} from '../../stores';
import {useModKey} from '../../composables/useModKey';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatShortcutsHelpDialog(props: ComponentProps) {
	const open = useModel<boolean>(props, 'open', {default: false});
	const store = useMainStore();

	const keyName = (key: string) => store.getTranslation(`chat.shortcuts.key_${key}`);
	const modKey = useModKey();

	const shortcuts = computed(() => [
		{labelKey: 'chat.shortcuts.new_chat', combos: [[modKey.value, keyName('shift'), 'O']]},
		{labelKey: 'chat.list.search_chats', combos: [[modKey.value, 'K']]},
		{labelKey: 'chat.shortcuts.stop_stream', combos: [[keyName('esc')]]},
		{labelKey: 'chat.shortcuts.focus_composer', combos: [['/']]},
		{labelKey: 'chat.shortcuts.toggle_help', combos: [['?'], [modKey.value, '/']]},
		{labelKey: 'chat.shortcuts.toggle_sidebar', combos: [[modKey.value, 'B']]},
		{labelKey: 'chat.shortcuts.send_message', combos: [[keyName('enter')]]},
		{labelKey: 'chat.shortcuts.new_line', combos: [[keyName('shift'), keyName('enter')]]},
	]);

	return (
		<ShadDialog
			open={open.value}
			onUpdateOpen={($value: any) => {
				open.value = $value;
			}}
		>
			<ShadDialogContent class='max-w-md'>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation('chat.shortcuts.title')}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{store.getTranslation('chat.shortcuts.description')}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<View class='block ' testID='shortcuts-help-dialog' web={{element: 'ul'}}>
					<Each of={each(shortcuts.value)} key={item => item.labelKey}>
						{item => (
							<View class='border-b border-border last:border-b-0 flex items-center justify-between gap-4 py-2.5 text-sm' web={{element: 'li'}}>
								<Text class='shrink min-w-auto text-foreground'>{store.getTranslation(item().labelKey)}</Text>
								<View class='min-w-auto flex shrink-0 items-center gap-1'>
									<Each of={each(item().combos)} key={(combo, comboIndex) => comboIndex}>
										{(combo, comboIndex) => (
											<>
												<If when={comboIndex() > 0}>
													<Text class='shrink min-w-auto px-0.5 text-xs text-muted-foreground'>{'/'}</Text>
												</If>
												<Each of={each(combo())} key={(key, keyIndex) => `${comboIndex()}-${keyIndex}`}>
													{(key, keyIndex) => (
														<View class='shrink font-mono inline-flex min-w-6 items-center justify-center rounded border border-border bg-muted px-1.5 py-0.5 text-xs text-foreground'>
															<Text class='shrink min-w-auto'>{key()}</Text>
														</View>
													)}
												</Each>
											</>
										)}
									</Each>
								</View>
							</View>
						)}
					</Each>
				</View>
			</ShadDialogContent>
		</ShadDialog>
	);
}
