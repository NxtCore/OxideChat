<template>
	<div class="space-y-1 text-xs text-muted-foreground" data-testid="open-source-links">
		<p>{{ store.getTranslation('open_source.label') }}</p>
		<div class="flex flex-wrap gap-x-3 gap-y-1">
			<a
				v-for="link in links"
				:key="link.name"
				:href="link.href"
				target="_blank"
				rel="noopener noreferrer"
				class="inline-flex items-center gap-1 hover:text-foreground"
			>
				<Github class="h-3.5 w-3.5" />
				{{ link.name }}
			</a>
		</div>
	</div>
</template>

<script setup lang="ts">
import {Github} from 'lucide-vue-next';
import {useMainStore} from '@/stores';
import {OMNIFERENCE_GITHUB, OXIDECHAT_GITHUB} from '~/utils/links';

const store = useMainStore();
const links = [
	{name: 'OxideChat', href: OXIDECHAT_GITHUB},
	{name: 'Omniference', href: OMNIFERENCE_GITHUB},
];
</script>
