<template>
	<ShadDialog :open="Boolean(isOpen && imageUrl)" @update:open="val => {if (!val) handleClose();}">
		<ShadDialogContent class="max-w-[90vw] max-h-[90vh] w-auto border-0 bg-transparent p-0 shadow-none sm:max-w-[90vw]" hide-close>
			<ShadDialogTitle class="sr-only">{{ accessibleTitle }}</ShadDialogTitle>
			<ShadDialogDescription class="sr-only">{{ accessibleTitle }}</ShadDialogDescription>
			<div v-if="imageUrl" class="relative flex items-center justify-center">
				<img :src="imageUrl" :alt="accessibleTitle" class="max-w-full max-h-[90vh] object-contain rounded-lg" />
				<ShadDialogClose as-child>
					<button
						type="button"
						:aria-label="closeLabel"
						class="absolute top-4 right-4 p-2 rounded-lg bg-background/80 backdrop-blur-sm hover:bg-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
					>
						<X class="h-5 w-5" aria-hidden="true" />
					</button>
				</ShadDialogClose>
				<div class="absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-2">
					<button
						type="button"
						class="px-4 py-2 rounded-lg bg-background/80 backdrop-blur-sm hover:bg-background transition-colors flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						@click="handleDownload"
					>
						<Download class="h-4 w-4" aria-hidden="true" />
						<span class="text-sm">{{ downloadLabel }}</span>
					</button>
					<button
						type="button"
						class="px-4 py-2 rounded-lg bg-background/80 backdrop-blur-sm hover:bg-background transition-colors flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						@click="handleCopy"
					>
						<Copy v-if="!copied" class="h-4 w-4" aria-hidden="true" />
						<Check v-else class="h-4 w-4" aria-hidden="true" />
						<span class="text-sm">{{ copyLabel }}</span>
					</button>
				</div>
			</div>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import {Download, Copy, X, Check} from 'lucide-vue-next';
import {useMainStore} from '~/stores';

const store = useMainStore();

const props = defineProps<{
	isOpen: boolean;
	imageUrl: string | null;
	altText?: string;
	filename?: string;
}>();

const emit = defineEmits<{
	close: [];
}>();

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
</script>

<style scoped>
.fade-enter-active,
.fade-leave-active {
	transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
	opacity: 0;
}
</style>
