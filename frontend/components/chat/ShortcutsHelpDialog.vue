<template>
	<ShadDialog v-model:open="open">
		<ShadDialogContent class="max-w-md">
			<ShadDialogHeader>
				<ShadDialogTitle>{{ store.getTranslation('chat.shortcuts.title') }}</ShadDialogTitle>
				<ShadDialogDescription>{{ store.getTranslation('chat.shortcuts.description') }}</ShadDialogDescription>
			</ShadDialogHeader>
			<ul class="divide-y divide-border" data-testid="shortcuts-help-dialog">
				<li v-for="item in shortcuts" :key="item.labelKey" class="flex items-center justify-between gap-4 py-2.5 text-sm">
					<span class="text-foreground">{{ store.getTranslation(item.labelKey) }}</span>
					<span class="flex shrink-0 items-center gap-1">
						<template v-for="(combo, comboIndex) in item.combos" :key="comboIndex">
							<span v-if="comboIndex > 0" class="px-0.5 text-xs text-muted-foreground">/</span>
							<kbd
								v-for="(key, keyIndex) in combo"
								:key="`${comboIndex}-${keyIndex}`"
								class="inline-flex min-w-6 items-center justify-center rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground"
							>
								{{ key }}
							</kbd>
						</template>
					</span>
				</li>
			</ul>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';

const open = defineModel<boolean>('open', {default: false});
const store = useMainStore();

const isMac = ref(false);
onMounted(() => {
	isMac.value = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
});

const keyName = (key: string) => store.getTranslation(`chat.shortcuts.key_${key}`);
const modKey = computed(() => keyName(isMac.value ? 'cmd' : 'ctrl'));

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
</script>
