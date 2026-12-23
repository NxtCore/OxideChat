<template>
	<div v-if="step.html || step.blocks" class="prose prose-sm max-w-none dark:prose-invert chat-prose [&>div:first-child>:first-child]:mt-0! [&>div:last-child>:last-child]:mb-0!" :class="step.kind === 'thought' ? 'activity-thought' : ''" data-testid="activity-prose" @click="emit('code-click', $event)">
		<template v-if="step.blocks"><div v-for="block in step.blocks" :key="block.key" v-html="block.html" /></template>
		<div v-else v-html="step.html" />
	</div>

	<div v-else-if="step.agent" class="space-y-2.5 text-[13px] leading-relaxed">
		<p class="text-muted-foreground">{{ step.agent.task }}</p>
		<p v-if="step.agent.activity" class="text-foreground" data-testid="subagent-card-activity">{{ step.agent.activity }}</p>
		<p v-else-if="step.agent.result" class="line-clamp-4 whitespace-pre-line text-foreground">{{ step.agent.result }}</p>
		<p v-if="step.tool?.error" role="alert" class="whitespace-pre-wrap text-destructive">{{ step.tool.error }}</p>
		<div v-if="step.agent.id" class="flex gap-4">
			<NuxtLink :to="`/chats/${step.agent.id}`" class="rounded-sm font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground focus-ring-visible" data-testid="activity-open-chat">{{ store.getTranslation('chat.activity.open_chat') }}</NuxtLink>
			<button v-if="step.state === 'running' && chatStore.activeChat" type="button" class="rounded-sm text-muted-foreground hover:text-destructive focus-ring-visible" data-testid="subagent-card-cancel" @click="chatStore.cancelSubagent(chatStore.activeChat.id, step.agent.id)">
				{{ store.getTranslation('subagents.card.cancel') }}
			</button>
		</div>
	</div>

	<div v-else-if="step.tool" class="space-y-3 text-[13px]">
		<dl v-if="input.length" class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
			<template v-for="[name, value] in input" :key="name">
				<dt class="text-muted-foreground">{{ name }}</dt>
				<dd class="break-words text-foreground">{{ value }}</dd>
			</template>
		</dl>
		<p v-if="step.tool.error" role="alert" class="whitespace-pre-wrap break-words text-destructive">{{ step.tool.error }}</p>
		<ul v-else-if="sources.length" class="space-y-2">
			<li v-for="source in sources" :key="source.n" class="leading-relaxed">
				<component :is="source.url ? 'a' : 'span'" :href="source.url || undefined" :target="source.url ? '_blank' : undefined" :rel="source.url ? 'noopener noreferrer' : undefined" class="font-medium text-foreground" :class="source.url ? 'underline decoration-border underline-offset-4 hover:decoration-foreground' : ''">
					{{ source.title }}{{ source.section ? ` › ${source.section}` : '' }}
				</component>
				<p class="line-clamp-2 text-muted-foreground">{{ source.text }}</p>
			</li>
		</ul>
		<button v-else-if="image" type="button" class="block w-fit max-w-full overflow-hidden rounded-lg transition-opacity hover:opacity-90 focus-ring-visible" data-preview-image @click="emit('code-click', $event)">
			<img :src="image" class="max-h-96 max-w-full object-contain" :alt="store.getTranslation('chat.tool_execution.generated_image')" />
		</button>
		<pre v-else-if="output" class="max-h-56 overflow-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-xs leading-relaxed text-foreground/90 whitespace-pre-wrap break-words" tabindex="0">{{ output }}</pre>
	</div>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {knowledgeSources, parseJson, toolImage, type ActivityStep} from '~/utils/chatActivity';

const props = defineProps<{step: ActivityStep}>();
const emit = defineEmits<{'code-click': [event: MouseEvent]}>();
const store = useMainStore();
const chatStore = useChatStore();

const input = computed<[string, string][]>(() => {
	const args = parseJson(props.step.tool?.input_args);
	if (!args || typeof args !== 'object') return props.step.tool?.input_args ? [[store.getTranslation('chat.tool_execution.arguments'), props.step.tool.input_args]] : [];
	return Object.entries(args).map(([name, value]) => [name, typeof value === 'string' ? value : JSON.stringify(value)]);
});
const sources = computed(() => (props.step.tool ? knowledgeSources(props.step.tool) : []));
const image = computed(() => toolImage(props.step.tool?.output));
const output = computed(() => {
	const raw = props.step.tool?.output;
	if (!raw) return '';
	const parsed = parseJson(raw);
	if (parsed === null) return raw;
	return typeof parsed === 'string' ? parsed : JSON.stringify(parsed, null, 2);
});
</script>
