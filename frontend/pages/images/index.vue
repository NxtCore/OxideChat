<template>
	<div class="h-full overflow-y-auto">
		<div class="mx-auto max-w-6xl px-4 py-6 lg:px-8">
			<h1 class="mb-4 text-xl font-semibold text-foreground">{{ store.getTranslation('images.title') }}</h1>
			<ImageComposer ref="composer" />
			<p v-if="images.modelsLoaded && !images.models.length" class="mt-3 text-sm text-muted-foreground" data-testid="image-no-models">
				{{ store.getTranslation('images.no_models') }}
			</p>

			<div v-if="failed" class="mt-10 flex flex-col items-center gap-3 text-center" role="alert">
				<p class="text-sm text-muted-foreground">{{ store.getTranslation('images.load_failed') }}</p>
				<ShadButton variant="outline" @click="load(images.loadMore)">{{ store.getTranslation('common.refresh') }}</ShadButton>
			</div>
			<div v-else-if="!images.loaded" class="mt-10 grid grid-cols-2 gap-3 lg:grid-cols-4">
				<ShadSkeleton v-for="index in 4" :key="index" class="aspect-square rounded-xl" />
			</div>
			<div v-else-if="!images.runs.length" class="mt-10" data-testid="image-empty">
				<h2 class="text-base font-medium text-foreground">{{ store.getTranslation('images.empty_title') }}</h2>
				<p class="mt-1 max-w-[65ch] text-sm text-muted-foreground">{{ store.getTranslation('images.empty_text') }}</p>
			</div>
			<div v-else class="mt-10 space-y-10">
				<ImageRunRow v-for="run in images.runs" :key="run.id" :run="run" @reuse="reuse(run)" @remove="removing = run" />
				<div v-if="images.hasMore" class="flex justify-center">
					<ShadButton variant="outline" :disabled="images.loading" @click="load(images.loadMore)"
						><Loader2 v-if="images.loading" class="animate-spin" />{{ store.getTranslation('images.load_more') }}</ShadButton
					>
				</div>
			</div>
		</div>

		<ShadDialog :open="removing !== null" @update:open="removing = null">
			<ShadDialogContent>
				<ShadDialogHeader>
					<ShadDialogTitle>{{ store.getTranslation('images.delete_title') }}</ShadDialogTitle>
					<ShadDialogDescription>{{ store.getTranslation('images.delete_text') }}</ShadDialogDescription>
				</ShadDialogHeader>
				<ShadDialogFooter>
					<ShadButton variant="outline" @click="removing = null">{{ store.getTranslation('common.cancel') }}</ShadButton>
					<ShadButton variant="destructive" @click="remove">{{ store.getTranslation('images.delete') }}</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	</div>
</template>

<script setup lang="ts">
import {useIntervalFn} from '@vueuse/core';
import {Loader2} from 'lucide-vue-next';
import {toast} from 'vue-sonner';
import ImageComposer from '~/components/images/ImageComposer.vue';
import ImageRunRow from '~/components/images/ImageRunRow.vue';
import {useChatStore} from '~/stores/chatStore';
import type {ImageRun} from '~/types/images';

definePageMeta({titleKey: 'images.title', titleFallback: 'Images'});

const store = useMainStore();
const images = useImageStore();
const chatStore = useChatStore();

const composer = ref<InstanceType<typeof ImageComposer>>();
const removing = ref<ImageRun | null>(null);
const failed = ref(false);

const allowed = store.base?.images.available ?? false;
if (!allowed) navigateTo('/', {replace: true});
if (chatStore.activeChat) chatStore.setActiveChat(null);

async function load(loadRuns: () => Promise<void>) {
	failed.value = false;
	try {
		await Promise.all([images.ensureModels(), loadRuns()]);
	} catch {
		failed.value = !images.loaded;
		if (images.loaded) toast.error(store.getTranslation('images.load_failed'));
	}
}

function reuse(run: ImageRun) {
	composer.value?.reuse(run);
}

async function remove() {
	const run = removing.value!;
	removing.value = null;
	try {
		await images.remove(run.id);
	} catch (error) {
		toast.error(errorMessage(error, store.getTranslation('images.delete_failed')));
	}
}

useIntervalFn(() => images.running && images.refreshRunning().catch(() => {}), 2000);

onMounted(() => allowed && load(images.loaded ? images.refresh : images.loadMore));
</script>
