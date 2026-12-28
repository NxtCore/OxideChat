<template>
	<ShadButton variant="ghost" size="icon-sm" :aria-label="store.getTranslation(isHidden ? 'images.show_part' : 'images.hide_part', {name})" @click="toggle">
		<EyeOff v-if="isHidden" class="text-muted-foreground" /><Eye v-else />
	</ShadButton>
</template>

<script setup lang="ts" generic="T extends string | number">
import {Eye, EyeOff} from 'lucide-vue-next';

const props = defineProps<{id: T; name: string}>();
const hidden = defineModel<T[]>('hidden', {required: true});

const store = useMainStore();
const isHidden = computed(() => hidden.value.includes(props.id));

function toggle() {
	hidden.value = isHidden.value ? hidden.value.filter(id => id !== props.id) : [...hidden.value, props.id];
}
</script>
