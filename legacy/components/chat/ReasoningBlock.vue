<template>
	<div class="flex w-full max-w-3xl flex-col gap-2" data-testid="reasoning-block">
		<button
			type="button"
			:aria-expanded="open"
			class="flex w-fit items-center gap-2 rounded-md py-1 text-sm text-muted-foreground transition-colors hover:text-foreground focus-ring-visible"
			data-testid="reasoning-toggle"
			@click="open = !open"
		>
			{{ store.getTranslation('chat.activity.thought') }}
			<ChevronRight class="h-3.5 w-3.5 transition-transform duration-200" :class="open ? 'rotate-90' : ''" aria-hidden="true" />
		</button>
		<Transition name="expand">
			<div v-if="open" class="activity-thought" data-testid="reasoning-content">
				<div v-if="blocks && blocks.length > 0" class="prose prose-sm dark:prose-invert chat-prose max-w-none" @click="emit('code-click', $event)">
					<div v-for="block in blocks" :key="block.key" v-html="block.html" />
				</div>
				<div v-else class="prose prose-sm dark:prose-invert chat-prose max-w-none" v-html="html" @click="emit('code-click', $event)" />
			</div>
		</Transition>
	</div>
</template>

<script setup lang="ts">
import {ChevronRight} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import type {RenderedMarkdownBlock} from '~/composables/useMarkdown';

defineProps<{html?: string; blocks?: RenderedMarkdownBlock[]}>();
const emit = defineEmits<{'code-click': [event: MouseEvent]}>();
const open = defineModel<boolean>('open', {default: false});
const store = useMainStore();
</script>

<style scoped>
.expand-enter-active,
.expand-leave-active {
	transition: all 0.3s ease;
	overflow: hidden;
}

.expand-enter-from,
.expand-leave-to {
	opacity: 0;
	max-height: 0;
	padding-top: 0;
	padding-bottom: 0;
}

.expand-enter-to,
.expand-leave-from {
	max-height: 500px;
}
</style>
