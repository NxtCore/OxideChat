<template>
	<div class="absolute right-4 top-3 z-20 max-sm:hidden" data-testid="chat-design-switcher">
		<ShadSelect :model-value="design" @update:model-value="setDesign($event as ChatDesign)">
			<ShadSelectTrigger class="h-8 border-border/40 bg-background text-[13px] capitalize" aria-label="Chat design"><ShadSelectValue /></ShadSelectTrigger>
			<ShadSelectContent>
				<ShadSelectItem v-for="name in CHAT_DESIGNS" :key="name" :value="name" class="capitalize">{{ name }}</ShadSelectItem>
			</ShadSelectContent>
		</ShadSelect>
	</div>
</template>

<script setup lang="ts">
import {CHAT_DESIGNS, type ChatDesign} from '~/composables/useChatDesign';

const {design, setDesign} = useChatDesign();
</script>
