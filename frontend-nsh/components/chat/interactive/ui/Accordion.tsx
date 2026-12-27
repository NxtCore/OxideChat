import {View, Text} from 'nsh';
import {cx} from '../../../../lib/utils';
import {ShadCollapsible, ShadCollapsibleTrigger, ShadCollapsibleContent} from '../../../../ui';
import {ChevronDown} from '../../../../lib/icons';
import type {UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {ref, computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiAccordion(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {str, bool, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

	const localOpen = ref(bool('defaultOpen'));
	const isOpen = computed(() => (bindKey.value && bound.value !== undefined ? Boolean(bound.value) : localOpen.value));

	function onToggle(open: boolean) {
		localOpen.value = open;
		if (bindKey.value) setBound(open, true);
	}

	return (
		<ShadCollapsible class='overflow-hidden rounded-lg border border-border bg-card' open={isOpen.value} testID='interactive-accordion' onUpdateOpen={onToggle}>
			<ShadCollapsibleTrigger
				class='flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted/50'
				testID='interactive-accordion-trigger'
			>
				<Text class='truncate'>{str('title')}</Text>
				<ChevronDown class={cx('h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200', isOpen.value ? 'rotate-180' : '')} />
			</ShadCollapsibleTrigger>
			<ShadCollapsibleContent>
				<View class='block space-y-3 border-t border-border px-3.5 py-3'>
					<InteractiveUiChildren nodes={props.node.children} path={props.path} />
				</View>
			</ShadCollapsibleContent>
		</ShadCollapsible>
	);
}
