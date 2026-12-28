import {cx} from '../lib/utils';
import {window, document} from '../lib/browser';
import {View, Text} from 'nsh';
import {useEmit} from '../lib/vue';
import {HtmlImg, HtmlButton} from '../ui/html';
import {ShadDialog, ShadDialogContent, ShadDialogTitle, ShadDialogDescription, ShadDialogClose} from '../ui';
import {Download, Copy, X, Check} from '../lib/icons';
import {useMainStore} from '../stores';
import {ref, computed, watch} from '../lib/vue';
import type {ComponentProps} from '../lib/vue';

export default function ImagePreview(
	props: {
		isOpen: boolean;
		imageUrl: string | null;
		altText?: string;
		filename?: string;
	} & ComponentProps
) {
	const store = useMainStore();

	const emit = useEmit(props);

	const copied = ref(false);

	const accessibleTitle = computed(() => props.altText || props.filename || 'Image preview');
	const closeLabel = computed(() => store.getTranslation('common.close') || 'Close');
	const downloadLabel = computed(() => store.getTranslation('chat.image_preview.download') || 'Download');
	const copyLabel = computed(() => {
		if (copied.value) return store.getTranslation('chat.image_preview.copied') || 'Copied!';
		return store.getTranslation('chat.image_preview.copy') || 'Copy URL';
	});

	function handleClose() {
		emit('close');
	}

	async function handleDownload() {
		if (!props.imageUrl) return;

		const a = document.createElement('a');

		try {
			const response = await fetch(props.imageUrl);
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const blob = await response.blob();
			const ext = blob.type.split('/')[1] || 'png';
			a.download = props.filename || `image-${Date.now()}.${ext}`;
			const url = URL.createObjectURL(blob);
			a.href = url;
			document.body.appendChild(a);
			a.click();
			document.body.removeChild(a);
			URL.revokeObjectURL(url);
		} catch (e) {
			a.download = props.filename || `image-${Date.now()}.png`;
			a.href = props.imageUrl;
			a.target = '_blank';
			a.click();
		}
	}

	async function handleCopy() {
		if (!props.imageUrl) return;
		await store.copyToClipboard(new URL(props.imageUrl, window.location.href).href);
		copied.value = true;
		setTimeout(() => {
			copied.value = false;
		}, 2000);
	}

	watch(
		() => props.isOpen,
		newVal => {
			if (!newVal) {
				copied.value = false;
			}
		}
	);

	return (
		<ShadDialog
			open={Boolean(props.isOpen && props.imageUrl)}
			onUpdateOpen={val => {
				if (!val) handleClose();
			}}
		>
			<ShadDialogContent class='border-border max-w-[90vw] max-h-[90vh] w-auto border-0 bg-transparent p-0 shadow-none sm:max-w-[90vw]' hideClose>
				<ShadDialogTitle class={cx('sr-only')}>
					<Text>{accessibleTitle.value}</Text>
				</ShadDialogTitle>
				<ShadDialogDescription class={cx('sr-only')}>
					<Text>{accessibleTitle.value}</Text>
				</ShadDialogDescription>
				<If when={props.imageUrl}>
					<View class='relative flex items-center justify-center'>
						<HtmlImg class={cx('shrink min-w-auto max-w-full max-h-[90vh] object-contain rounded-lg')} src={props.imageUrl} alt={accessibleTitle.value} />
						<ShadDialogClose asChild>
							<HtmlButton
								class='absolute top-4 right-4 p-2 rounded-lg bg-background/80 backdrop-blur-sm hover:bg-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
								type='button'
								accessibilityLabel={closeLabel.value}
							>
								<Text>
									<X class='h-5 w-5' accessibilityElementsHidden />
								</Text>
							</HtmlButton>
						</ShadDialogClose>
						<View class='shrink min-w-auto absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-2'>
							<HtmlButton
								class='shrink min-w-auto px-4 py-2 rounded-lg bg-background/80 backdrop-blur-sm hover:bg-background transition-colors flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
								type='button'
								onClick={handleDownload}
							>
								<Download class='h-4 w-4' accessibilityElementsHidden />
								<Text class='shrink min-w-auto text-sm'>{downloadLabel.value}</Text>
							</HtmlButton>
							<HtmlButton
								class='shrink min-w-auto px-4 py-2 rounded-lg bg-background/80 backdrop-blur-sm hover:bg-background transition-colors flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
								type='button'
								onClick={handleCopy}
							>
								<If when={!copied.value} else={<Check class='h-4 w-4' accessibilityElementsHidden />}>
									<Copy class='h-4 w-4' accessibilityElementsHidden />
								</If>
								<Text class='shrink min-w-auto text-sm'>{copyLabel.value}</Text>
							</HtmlButton>
						</View>
					</View>
				</If>
			</ShadDialogContent>
		</ShadDialog>
	);
}
