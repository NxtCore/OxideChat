<template>
	<ShadTabs default-value="edit" class="flex min-h-0 flex-1 flex-col gap-0">
		<ShadTabsList class="mx-4 mt-4 shrink-0">
			<ShadTabsTrigger value="edit">{{ store.getTranslation('images.svg.edit') }}</ShadTabsTrigger>
			<ShadTabsTrigger value="code" data-testid="svg-tab-code">{{ store.getTranslation('images.svg.code') }}</ShadTabsTrigger>
		</ShadTabsList>

		<ShadTabsContent value="edit" class="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
			<section v-if="colors.length">
				<h2 class="mb-2 text-sm font-medium">{{ store.getTranslation('images.svg.colors') }}</h2>
				<div class="flex flex-wrap gap-2">
					<label
						v-for="color in colors"
						:key="color"
						class="relative h-9 w-9 cursor-pointer rounded-md border border-foreground/20 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/60"
						:style="{backgroundColor: edits.colors[color] ?? color}"
						:title="edits.colors[color] ?? color"
						data-testid="svg-color"
					>
						<input
							type="color"
							class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
							:value="edits.colors[color] ?? color"
							:aria-label="store.getTranslation('images.svg.change_color', {color: edits.colors[color] ?? color})"
							@input="setColor(color, ($event.target as HTMLInputElement).value)"
						/>
					</label>
				</div>
			</section>

			<section v-if="content.texts.length">
				<h2 class="mb-2 text-sm font-medium">{{ store.getTranslation('images.svg.texts') }}</h2>
				<div class="space-y-2">
					<ShadInput
						v-for="(text, index) in content.texts"
						:key="index"
						:model-value="edits.texts[index] ?? text"
						:aria-label="store.getTranslation('images.svg.change_text', {text})"
						data-testid="svg-text"
						@update:model-value="setText(index, String($event))"
					/>
				</div>
			</section>

			<section v-if="content.parts.length > 1">
				<h2 class="mb-2 text-sm font-medium">{{ store.getTranslation('images.svg.parts') }}</h2>
				<ul class="-mx-2">
					<li
						v-for="part in content.parts"
						:key="part.index"
						class="flex items-center gap-2 rounded-md py-0.5 pl-2 pr-1 text-sm hover:bg-accent/60"
						data-testid="svg-part"
						@pointerenter="focus = part.index"
						@pointerleave="focus = null"
					>
						<span class="min-w-0 flex-1 truncate" :class="{'text-muted-foreground line-through': edits.hidden.includes(part.index)}">{{
							labelOf(part)
						}}</span>
						<ShadButton
							variant="ghost"
							size="icon-sm"
							:aria-label="store.getTranslation(edits.hidden.includes(part.index) ? 'images.show_part' : 'images.hide_part', {name: labelOf(part)})"
							@focus="focus = part.index"
							@blur="focus = null"
							@click="toggle(part.index)"
						>
							<EyeOff v-if="edits.hidden.includes(part.index)" class="text-muted-foreground" /><Eye v-else />
						</ShadButton>
					</li>
				</ul>
			</section>
		</ShadTabsContent>

		<ShadTabsContent value="code" class="flex min-h-0 flex-1 flex-col gap-3 p-4">
			<ShadButton variant="outline" size="sm" class="self-start" data-testid="svg-copy" @click="copy(code)"
				><Check v-if="copied" /><Copy v-else />{{ store.getTranslation(copied ? 'images.svg.copied' : 'images.svg.copy') }}</ShadButton
			>
			<pre class="min-h-0 flex-1 overflow-auto rounded-lg border border-border bg-background p-3 text-xs leading-relaxed" tabindex="0" data-testid="svg-code"><code>{{ code }}</code></pre>
		</ShadTabsContent>

		<div v-if="hasSvgEdits(edits)" class="flex shrink-0 gap-2 border-t border-border p-4" data-testid="svg-save-bar">
			<ShadButton variant="ghost" @click="edits = noSvgEdits()">{{ store.getTranslation('images.svg.discard') }}</ShadButton>
			<ShadButton class="flex-1" :disabled="saving" data-testid="svg-save" @click="$emit('save', code)"
				><Loader2 v-if="saving" class="animate-spin" />{{ store.getTranslation('images.svg.save') }}</ShadButton
			>
		</div>
	</ShadTabs>
</template>

<script setup lang="ts">
import {useClipboard} from '@vueuse/core';
import {Check, Copy, Eye, EyeOff, Loader2} from 'lucide-vue-next';
import {applySvgEdits, hasSvgEdits, noSvgEdits, readSvg, svgColors, type SvgPart} from '~/utils/svgEdit';

const props = defineProps<{markup: string; saving: boolean}>();
const emit = defineEmits<{save: [svg: string]; preview: [svg: string]}>();

const store = useMainStore();
const {copy, copied} = useClipboard();

const edits = ref(noSvgEdits());
const focus = ref<number | null>(null);

const colors = computed(() => svgColors(props.markup).slice(0, 24));
const content = computed(() => readSvg(props.markup));
const code = computed(() => applySvgEdits(props.markup, edits.value));

const labelOf = (part: SvgPart) => part.name ?? store.getTranslation('images.svg.unnamed_part', {number: part.index + 1});

watch([code, focus], () => emit('preview', focus.value === null ? code.value : applySvgEdits(props.markup, edits.value, focus.value)), {immediate: true});

function setColor(color: string, value: string) {
	if (value === color) delete edits.value.colors[color];
	else edits.value.colors[color] = value;
}

function setText(index: number, value: string) {
	if (value === content.value.texts[index]) delete edits.value.texts[index];
	else edits.value.texts[index] = value;
}

function toggle(index: number) {
	const {hidden} = edits.value;
	edits.value.hidden = hidden.includes(index) ? hidden.filter(part => part !== index) : [...hidden, index];
}
</script>
