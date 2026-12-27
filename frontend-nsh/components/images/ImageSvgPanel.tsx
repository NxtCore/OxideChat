import {View, Text, Scroll} from 'nsh';
import {useEmit, useModel, each, css, unref} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlLabel, HtmlInput, HtmlDiv} from '../../ui/html';
import {ShadTabs, ShadTabsList, ShadTabsTrigger, ShadTabsContent, ShadInput, ShadButton} from '../../ui';
import {useClipboard} from '../../lib/vueuse';
import {Check, Copy, Loader2} from '../../lib/icons';
import ImageHideButton from './ImageHideButton';
import {applySvgEdits, hasSvgEdits, noSvgEdits, readSvg, svgColors, type SvgEdits, type SvgPart} from '../../../frontend/utils/svgEdit';
import {useMainStore} from '../../stores';
import {ref, computed, watch} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ImagesImageSvgPanel(props: {markup: string; saving: boolean} & ComponentProps) {
	const emit = useEmit(props);
	const edits = useModel<SvgEdits>(props, 'edits', {required: true});

	const store = useMainStore();
	const {copy, copied} = useClipboard();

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

	return (
		<ShadTabs class='flex min-h-0 flex-1 flex-col gap-0' defaultValue='edit'>
			<ShadTabsList class='mx-4 mt-4 shrink-0'>
				<ShadTabsTrigger value='edit'>
					<Text class='shrink min-w-auto'>{store.getTranslation('images.svg.edit')}</Text>
				</ShadTabsTrigger>
				<ShadTabsTrigger value='code' testID='svg-tab-code'>
					<Text class='shrink min-w-auto'>{store.getTranslation('images.svg.code')}</Text>
				</ShadTabsTrigger>
			</ShadTabsList>
			<ShadTabsContent class={cx('min-h-0 flex-1 space-y-6 overflow-y-auto p-4')} value='edit'>
				<If when={colors.value.length}>
					<View class='block' web={{element: 'section'}}>
						<Text class='mb-2 text-sm font-medium' role='header' accessibilityLevel={2}>
							{store.getTranslation('images.svg.colors')}
						</Text>
						<View class='flex flex-wrap gap-2'>
							<Each of={each(colors.value)} key={color => color}>
								{color => (
									<HtmlLabel
										class='shrink relative h-9 w-9 cursor-pointer rounded-md border border-foreground/20 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/60'
										accessibilityHint={edits.value.colors[color()] ?? color()}
										testID='svg-color'
										style={css({backgroundColor: edits.value.colors[color()] ?? color()})}
									>
										<HtmlInput
											class='absolute inset-0 h-full w-full cursor-pointer opacity-0'
											type='color'
											value={edits.value.colors[color()] ?? color()}
											accessibilityLabel={store.getTranslation('images.svg.change_color', {color: edits.value.colors[color()] ?? color()})}
											onInput={($event: any) => {
												setColor(color(), ($event.target as HTMLInputElement).value);
											}}
										/>
									</HtmlLabel>
								)}
							</Each>
						</View>
					</View>
				</If>
				<If when={content.value.texts.length}>
					<View class='block' web={{element: 'section'}}>
						<Text class='mb-2 text-sm font-medium' role='header' accessibilityLevel={2}>
							{store.getTranslation('images.svg.texts')}
						</Text>
						<View class='block space-y-2'>
							<Each of={each(content.value.texts)} key={(text, index) => index}>
								{(text, index) => (
									<ShadInput
										modelValue={edits.value.texts[index()] ?? text()}
										accessibilityLabel={store.getTranslation('images.svg.change_text', {text: text()})}
										testID='svg-text'
										onUpdateModelValue={($event: any) => {
											setText(index(), String($event));
										}}
									/>
								)}
							</Each>
						</View>
					</View>
				</If>
				<If when={content.value.parts.length > 1}>
					<View class='block' web={{element: 'section'}}>
						<Text class='mb-2 text-sm font-medium' role='header' accessibilityLevel={2}>
							{store.getTranslation('images.svg.parts')}
						</Text>
						<View class='block -mx-2' web={{element: 'ul'}}>
							<Each of={each(content.value.parts)} key={part => part.index}>
								{part => (
									<HtmlDiv
										class='flex items-center gap-2 rounded-md py-0.5 pl-2 pr-1 text-sm hover:bg-accent/60'
										testID='svg-part'
										onPointerenter={() => {
											focus.value = part().index;
										}}
										onPointerleave={() => {
											focus.value = null;
										}}
									>
										<Text class={cx('min-w-0 flex-1 truncate', {'text-muted-foreground line-through': edits.value.hidden.includes(part().index)})}>
											{labelOf(part())}
										</Text>
										<ImageHideButton
											id={part().index}
											hidden={edits.value.hidden}
											onUpdateHidden={($value: any) => {
												edits.value.hidden = $value;
											}}
											name={labelOf(part())}
											onFocus={() => {
												focus.value = part().index;
											}}
											onBlur={() => {
												focus.value = null;
											}}
										/>
									</HtmlDiv>
								)}
							</Each>
						</View>
					</View>
				</If>
			</ShadTabsContent>
			<ShadTabsContent class='flex min-h-0 flex-1 flex-col gap-3 p-4' value='code'>
				<ShadButton
					class='self-start'
					variant='outline'
					size='sm'
					testID='svg-copy'
					onClick={() => {
						copy(code.value);
					}}
				>
					<If when={unref(copied)} else={<Copy />}>
						<Check />
					</If>
					<Text class='shrink min-w-auto'>{store.getTranslation(unref(copied) ? 'images.svg.copied' : 'images.svg.copy')}</Text>
				</ShadButton>
				<Scroll
					keyboardShouldPersistTaps='handled'
					class='font-mono min-h-0 flex-1 rounded-lg border border-border bg-background text-xs leading-relaxed whitespace-nowrap'
					contentClass='block p-3'
					testID='svg-code'
				>
					<Text class='font-mono'>{code.value}</Text>
				</Scroll>
			</ShadTabsContent>
			<If when={hasSvgEdits(edits.value)}>
				<View class='flex shrink-0 gap-2 border-t border-border p-4' testID='svg-save-bar'>
					<ShadButton
						variant='ghost'
						onClick={() => {
							edits.value = noSvgEdits();
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation('images.svg.discard')}</Text>
					</ShadButton>
					<ShadButton
						class='flex-1'
						disabled={props.saving}
						testID='svg-save'
						onClick={() => {
							emit('save', code.value);
						}}
					>
						<If when={props.saving}>
							<Loader2 class='animate-spin' />
						</If>
						<Text class='shrink min-w-auto'>{store.getTranslation('images.svg.save')}</Text>
					</ShadButton>
				</View>
			</If>
		</ShadTabs>
	);
}
