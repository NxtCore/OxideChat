import {window, navigator} from '../../lib/browser';
import {View, Text, Scroll} from 'nsh';
import {useEmit} from '../../lib/vue';
import {canRenderSandboxedHtml, HtmlIframe, WideScroll} from '../../ui/html';
import {
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadTabs,
	ShadTabsList,
	ShadTabsTrigger,
	ShadDialogClose,
	ShadButton,
	ShadDialogFooter,
} from '../../ui';
import {Copy, Check, X} from '../../lib/icons';
import {generatePreviewHtml, wrapPreviewInSandbox} from '../../composables/useMarkdown';
import {useMainStore} from '../../stores';
import {ref, computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatCodePreview(
	props: {
		code: string;
		language: string;
		isOpen: boolean;
	} & ComponentProps
) {
	const store = useMainStore();

	const emit = useEmit(props);

	const sandboxed = canRenderSandboxedHtml();
	const activeTab = ref<'preview' | 'code'>(sandboxed ? 'preview' : 'code');
	const copied = ref(false);

	const previewHtml = computed(() => {
		return generatePreviewHtml(props.code, props.language);
	});

	function handleOpenChange(open: boolean) {
		if (!open) {
			emit('close');
		}
	}

	function copyCode() {
		navigator.clipboard.writeText(props.code);
		copied.value = true;
		setTimeout(() => {
			copied.value = false;
		}, 2000);
	}

	function openInNewTab() {
		if (!sandboxed) return;
		const blob = new Blob([wrapPreviewInSandbox(previewHtml.value)], {type: 'text/html'});
		const url = URL.createObjectURL(blob);
		const win = window.open(url, '_blank', 'noopener');
		if (!win) {
			URL.revokeObjectURL(url);
		}
	}

	return (
		<ShadDialog open={props.isOpen} onUpdateOpen={handleOpenChange}>
			<ShadDialogContent class='max-w-4xl h-[80vh] flex flex-col p-0 gap-0' hideClose>
				<ShadDialogHeader class='px-4 py-3 border-b border-border'>
					<View class='flex items-center justify-between'>
						<ShadDialogTitle class='text-sm font-medium'>
							<Text>
								{store.getTranslation('chat.code_preview.title')} {props.language.toUpperCase()}
							</Text>
						</ShadDialogTitle>
						<View class='shrink min-w-auto flex items-center gap-3'>
							<ShadTabs
								modelValue={activeTab.value}
								onUpdateModelValue={($value: any) => {
									activeTab.value = $value;
								}}
							>
								<ShadTabsList class='h-8'>
									<If when={sandboxed}>
										<ShadTabsTrigger class='h-7 px-3 text-xs' value='preview'>
											<Text class='shrink min-w-auto'>{store.getTranslation('chat.code_preview.preview')}</Text>
										</ShadTabsTrigger>
									</If>
									<ShadTabsTrigger class='h-7 px-3 text-xs' value='code'>
										<Text class='shrink min-w-auto'>{store.getTranslation('chat.code_preview.code')}</Text>
									</ShadTabsTrigger>
								</ShadTabsList>
							</ShadTabs>
							<ShadDialogClose asChild>
								<ShadButton class='h-8 w-8' variant='ghost' size='icon' accessibilityLabel={store.getTranslation('chat.code_preview.close')}>
									<X class='size-4' accessibilityElementsHidden />
								</ShadButton>
							</ShadDialogClose>
						</View>
					</View>
				</ShadDialogHeader>
				<View class='block flex-1 min-h-0 overflow-hidden'>
					<If when={sandboxed}>
						<View class='block h-full bg-white' classList={{hidden: !(activeTab.value === 'preview')}}>
							<HtmlIframe
								class='border-border w-full h-full border-0'
								accessibilityHint={`${store.getTranslation('chat.code_preview.title')} ${props.language.toUpperCase()}`}
								srcdoc={previewHtml.value}
								sandbox='allow-scripts'
							/>
						</View>
					</If>
					<Scroll keyboardShouldPersistTaps='handled' class='h-full bg-muted/30' contentClass='block p-4' classList={{hidden: !(activeTab.value === 'code')}}>
						<View class='block rounded-lg border border-border bg-card overflow-hidden'>
							<View class='flex items-center justify-between px-4 py-2 bg-muted border-b border-border'>
								<Text class='shrink min-w-auto text-xs font-mono text-muted-foreground uppercase'>{props.language}</Text>
								<ShadButton class='h-7 text-xs' variant='ghost' size='sm' onClick={copyCode}>
									<If when={copied.value} else={<Copy class='size-3.5' />}>
										<Check class='size-3.5' />
									</If>
									<Text class='shrink min-w-auto'>
										{copied.value ? store.getTranslation('chat.code_preview.copied') : store.getTranslation('chat.code_preview.copy')}
									</Text>
								</ShadButton>
							</View>
							<WideScroll class='font-mono whitespace-pre' contentClass='block p-4'>
								<Text class='min-h-6 pt-0.5'>
									<Text class='font-mono text-sm leading-relaxed'>{props.code}</Text>
								</Text>
							</WideScroll>
						</View>
					</Scroll>
				</View>
				<ShadDialogFooter class='px-4 py-3 border-t border-border'>
					<View class='flex items-center justify-between w-full'>
						<View class='shrink min-w-auto flex items-center gap-4'>
							<Text class='shrink min-w-auto text-xs text-muted-foreground'>
								{store.getTranslation('chat.code_preview.lines', {count: props.code.split('\n').length})}
							</Text>
						</View>
						<View class='shrink min-w-auto flex gap-2'>
							<If when={sandboxed}>
								<ShadButton variant='outline' size='sm' onClick={openInNewTab}>
									<Text class='shrink min-w-auto'>{store.getTranslation('chat.code_preview.open_in_tab')}</Text>
								</ShadButton>
							</If>
							<ShadDialogClose asChild>
								<ShadButton size='sm'>
									<Text class='shrink min-w-auto'>{store.getTranslation('chat.code_preview.close')}</Text>
								</ShadButton>
							</ShadDialogClose>
						</View>
					</View>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
