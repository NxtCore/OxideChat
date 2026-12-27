import {View, Text} from 'nsh';
import {withDefaults, useEmit, renderSlot, unref} from '../lib/vue';
import {dom} from '../lib/dom';
import {cx} from '../lib/utils';
import {HtmlButton, HtmlImg, HtmlInput, HtmlForm} from '../ui/html';
import {ShadButton, ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadInput, ShadDialogFooter} from '../ui';
import {AlertTriangle, ImageIcon, Loader2, Pencil, Trash2, Upload} from '../lib/icons';
import {cn} from '../lib/utils';
import {useMainStore} from '../stores';
import {useImageUpload, ImageUploadError, firstImageFile, IMAGE_UPLOAD_TYPES} from '../composables/useImageUpload';
import {ref, computed, watch} from '../lib/vue';
import {fileUrl} from '../composables/api/files';
import type {ComponentProps} from '../lib/vue';

export default function ImagePicker(
	__props: {
		modelValue: string | null;
		valueMode?: 'url' | 'id';
		allowLink?: boolean;
		disabled?: boolean;
		size?: 'sm' | 'md';
		title?: string;
		testId?: string;
	} & ComponentProps
) {
	const props = withDefaults(__props, {valueMode: 'url', allowLink: true, disabled: false, size: 'md', title: undefined, testId: 'image-picker'});

	const emit = useEmit(__props);

	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`image_picker.${key}`);
	const {uploading, upload} = useImageUpload();

	const open = ref(false);
	const dragging = ref(false);
	const broken = ref(false);
	const link = ref('');
	const linkError = ref<string | null>(null);
	const fileInput = ref<HTMLInputElement | null>(null);
	let dragDepth = 0;

	const heightClass = computed(() => (props.size === 'sm' ? 'h-12' : 'h-16'));
	const sizeClass = computed(() => (props.size === 'sm' ? 'h-12 w-12' : 'h-16 w-16'));
	const src = computed(() => (props.modelValue ? (props.valueMode === 'id' ? fileUrl(props.modelValue) : props.modelValue) : null));

	watch(src, () => (broken.value = false));
	watch(open, isOpen => {
		if (!isOpen) return;
		link.value =
			props.valueMode === 'url' && props.modelValue && !props.modelValue.startsWith('/api/v1/files/') && !props.modelValue.startsWith('/api/v1/images/')
				? props.modelValue
				: '';
		linkError.value = null;
	});

	function setValue(value: string | null) {
		emit('update:modelValue', value);
	}

	async function uploadFile(file: File) {
		if (props.disabled || uploading.value) return;
		try {
			const stored = await upload(file);
			setValue(props.valueMode === 'id' ? stored.id : stored.url);
			open.value = false;
		} catch (error) {
			store.toast(store.getTranslation(error instanceof ImageUploadError ? error.key : 'image_picker.errors.upload'), {type: 'error'});
		}
	}

	function onFileInput(event: Event) {
		const target = event.target as HTMLInputElement;
		const file = firstImageFile(target.files);
		target.value = '';
		if (file) uploadFile(file);
	}

	function onDragEnter(event: DragEvent) {
		if (props.disabled || !event.dataTransfer?.types.includes('Files')) return;
		dragDepth++;
		dragging.value = true;
	}

	function onDragLeave() {
		dragDepth = Math.max(0, dragDepth - 1);
		if (dragDepth === 0) dragging.value = false;
	}

	function onDrop(event: DragEvent) {
		dragDepth = 0;
		dragging.value = false;
		const file = firstImageFile(event.dataTransfer?.files);
		if (file) uploadFile(file);
	}

	function onPaste(event: ClipboardEvent) {
		const file = firstImageFile(event.clipboardData?.items);
		if (!file) return;
		event.preventDefault();
		uploadFile(file);
	}

	function applyLink() {
		const value = link.value.trim();
		if (!/^https?:\/\/\S+$/i.test(value)) {
			linkError.value = 'errors.link';
			return;
		}
		setValue(value);
		open.value = false;
	}

	function removeAndClose() {
		setValue(null);
		open.value = false;
	}

	return (
		<View class='shrink min-w-auto flex items-center gap-3'>
			<HtmlButton
				class={cx(
					'shrink min-w-auto',
					cn(
						'group relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60',
						dragging.value ? 'border-primary ring-2 ring-primary/30' : 'border-border',
						sizeClass.value
					)
				)}
				type='button'
				testID={props.testId}
				disabled={props.disabled}
				accessibilityLabel={t('change')}
				onClick={() => {
					open.value = true;
				}}
				onDragenter={onDragEnter}
				onDragover={() => {}}
				onDragleave={onDragLeave}
				onDrop={onDrop}
				onPaste={onPaste}
			>
				<If
					when={src.value && !broken.value}
					else={
						<If when={props.fallbackSlot} else={<ImageIcon class='h-1/2 w-1/2 text-muted-foreground' />}>
							{renderSlot(props.fallbackSlot)}
						</If>
					}
				>
					<HtmlImg
						class='shrink h-full w-full object-cover'
						src={src.value}
						alt=''
						testID={`${props.testId}-preview`}
						onError={() => {
							broken.value = true;
						}}
					/>
				</If>
				<If when={!props.disabled}>
					<View
						class={cx(
							'shrink min-w-auto absolute inset-0 flex items-center justify-center bg-background/70 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100',
							{'opacity-100': unref(uploading) || dragging.value}
						)}
					>
						<If
							when={unref(uploading)}
							else={
								<If when={dragging.value} else={<Pencil class='h-4 w-4 text-foreground' />}>
									<Upload class='h-5 w-5 text-primary' />
								</If>
							}
						>
							<Loader2 class='h-5 w-5 animate-spin text-foreground' />
						</If>
					</View>
				</If>
			</HtmlButton>
			<View class={cx('shrink min-w-auto block', cn('flex min-w-0 flex-col justify-center gap-1.5', heightClass.value))}>
				<View class='shrink flex flex-wrap gap-2'>
					<ShadButton
						class='h-8 gap-1.5'
						variant='outline'
						size='sm'
						type='button'
						disabled={props.disabled || unref(uploading)}
						testID={`${props.testId}-change`}
						onClick={() => {
							open.value = true;
						}}
					>
						<Upload class='h-3.5 w-3.5' />
						<Text class='shrink min-w-auto'>{props.modelValue ? t('change') : t('choose')}</Text>
					</ShadButton>
					<If when={props.modelValue}>
						<ShadButton
							class='h-8 gap-1.5 text-destructive'
							variant='ghost'
							size='sm'
							type='button'
							disabled={props.disabled}
							testID={`${props.testId}-remove`}
							onClick={() => {
								setValue(null);
							}}
						>
							<Trash2 class='h-3.5 w-3.5' />
							<Text class='shrink min-w-auto'>{store.getTranslation('common.remove')}</Text>
						</ShadButton>
					</If>
				</View>
				<If
					when={broken.value && src.value}
					else={
						<Text class='shrink truncate text-xs text-muted-foreground' web={{element: 'p'}}>
							{t('drop_hint')}
						</Text>
					}
				>
					<View class='shrink flex items-center gap-1 text-xs text-destructive' role='alert' web={{element: 'p'}}>
						<AlertTriangle class='h-3 w-3 shrink-0' accessibilityElementsHidden />
						<Text class='shrink min-w-auto'>{t('broken')}</Text>
					</View>
				</If>
			</View>
			<HtmlInput
				class='shrink min-w-auto hidden'
				ref={(el: any) => {
					fileInput.value = dom(el);
				}}
				type='file'
				accept={IMAGE_UPLOAD_TYPES.join(',')}
				testID={`${props.testId}-input`}
				onChange={onFileInput}
			/>
			<ShadDialog
				open={open.value}
				onUpdateOpen={($value: any) => {
					open.value = $value;
				}}
			>
				<ShadDialogContent class='sm:max-w-md' testID={`${props.testId}-dialog`} onPaste={onPaste}>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{props.title ?? t('title')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{t('description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<HtmlButton
						class={cx(
							cn(
								'flex w-full flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
								dragging.value ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50 hover:bg-accent/30'
							)
						)}
						type='button'
						testID={`${props.testId}-dropzone`}
						disabled={unref(uploading)}
						onClick={() => {
							fileInput.value?.click();
						}}
						onDragenter={onDragEnter}
						onDragover={() => {}}
						onDragleave={onDragLeave}
						onDrop={onDrop}
					>
						<View class='shrink flex h-20 w-20 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted'>
							<If
								when={unref(uploading)}
								else={
									<If
										when={src.value && !broken.value}
										else={
											<If when={props.fallbackSlot} else={<ImageIcon class='h-8 w-8 text-muted-foreground' />}>
												{renderSlot(props.fallbackSlot)}
											</If>
										}
									>
										<HtmlImg class='shrink h-full w-full object-cover' src={src.value} alt='' />
									</If>
								}
							>
								<Loader2 class='h-6 w-6 animate-spin text-muted-foreground' />
							</If>
						</View>
						<View class='shrink block space-y-1'>
							<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
								{unref(uploading) ? t('uploading') : dragging.value ? t('drop_now') : t('drop_title')}
							</Text>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{t('formats')}
							</Text>
						</View>
					</HtmlButton>
					<If when={props.allowLink}>
						<View class='flex items-center gap-3 text-xs text-muted-foreground'>
							<View class='min-w-auto block h-px flex-1 bg-border' />
							<Text class='shrink min-w-auto'>{t('or_link')}</Text>
							<View class='min-w-auto block h-px flex-1 bg-border' />
						</View>
						<HtmlForm class='space-y-1.5' onSubmit={applyLink}>
							<View class='flex gap-2'>
								<ShadInput
									class='flex-1'
									modelValue={link.value}
									onUpdateModelValue={($value: any) => {
										link.value = $value;
									}}
									inputmode='url'
									accessibilityLabel={t('or_link')}
									placeholder='https://example.com/icon.png'
									maxlength='500'
									testID={`${props.testId}-link`}
								/>
								<ShadButton type='submit' variant='outline' disabled={!link.value.trim()} testID={`${props.testId}-link-apply`}>
									<Text class='shrink min-w-auto'>{t('use_link')}</Text>
								</ShadButton>
							</View>
							<If when={linkError.value}>
								<Text class='text-xs text-destructive' role='alert' web={{element: 'p'}}>
									{t(linkError.value)}
								</Text>
							</If>
						</HtmlForm>
					</If>
					<ShadDialogFooter class='sm:justify-between'>
						<If when={props.modelValue} else={<View class='block' />}>
							<ShadButton class='text-destructive' variant='ghost' type='button' onClick={removeAndClose}>
								<Trash2 class='h-4 w-4' />
								<Text class='shrink min-w-auto'>{store.getTranslation('common.remove')}</Text>
							</ShadButton>
						</If>
						<ShadButton
							variant='outline'
							type='button'
							onClick={() => {
								open.value = false;
							}}
						>
							<Text class='shrink min-w-auto'>{t('close')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</View>
	);
}
