import {View, Text} from 'nsh';
import {css} from '../../../../lib/vue';
import {ShadButton, ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle} from '../../../../ui';
import {Maximize2} from '../../../../lib/icons';
import FlowCanvas from '../../../flow/FlowCanvas';
import {useMainStore} from '../../../../stores';
import {layoutDiagram, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {ref, computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiDiagram(props: {node: UiElementNode; path: string} & ComponentProps) {
	const store = useMainStore();
	const {str, num, array} = useInteractiveUiNode(() => props.node);

	const isExpanded = ref(false);
	const selectedId = ref<string | null>(null);

	const layout = computed(() => layoutDiagram(array('nodes'), array('edges')));
	const canvasHeight = computed(() => Math.min(460, Math.max(240, num('height', 320))));
	const selectedNode = computed(() => (selectedId.value ? layout.value.nodes.find(n => n.id === selectedId.value) : undefined));

	function onSelect(id: string) {
		selectedId.value = selectedId.value === id ? null : id;
	}

	return (
		<View class='shrink min-w-auto block overflow-hidden rounded-lg border border-border bg-card' testID='interactive-diagram'>
			<If when={str('title') || layout.value.nodes.length > 0}>
				<View class='flex items-center justify-between gap-2 border-b border-border px-3.5 py-2'>
					<If when={str('title')}>
						<Text class='shrink truncate text-sm font-semibold text-foreground' web={{element: 'p'}}>
							{str('title')}
						</Text>
					</If>
					<If when={layout.value.nodes.length > 0}>
						<ShadButton
							class='ml-auto h-7 w-7 shrink-0'
							type='button'
							variant='ghost'
							size='icon'
							accessibilityHint={store.getTranslation('chat.interactive_ui.expand')}
							accessibilityLabel={store.getTranslation('chat.interactive_ui.expand')}
							testID='interactive-diagram-expand'
							onClick={() => {
								isExpanded.value = true;
							}}
						>
							<Maximize2 class='h-3.5 w-3.5' />
						</ShadButton>
					</If>
				</View>
			</If>
			<If
				when={layout.value.nodes.length === 0}
				else={
					<>
						<View class='block' style={css({height: `${canvasHeight.value}px`})}>
							<FlowCanvas nodes={layout.value.nodes} edges={layout.value.edges} selected={selectedId.value} selectable onSelect={onSelect} />
						</View>
						<If when={selectedNode.value}>
							<View class='block space-y-1 border-t border-border bg-muted/30 px-3.5 py-2.5 text-xs'>
								<View class='flex items-center justify-between gap-2'>
									<Text class='shrink min-w-auto font-semibold text-foreground' web={{element: 'p'}}>
										{selectedNode.value.title}
									</Text>
									<If when={selectedNode.value.badge}>
										<Text class='shrink min-w-auto rounded-full border border-border bg-card px-2 py-0.5 text-[10px] font-medium text-muted-foreground'>
											{selectedNode.value.badge}
										</Text>
									</If>
								</View>
								<If when={selectedNode.value.subtitle}>
									<Text class='text-muted-foreground' web={{element: 'p'}}>
										{selectedNode.value.subtitle}
									</Text>
								</If>
								<If when={selectedNode.value.note}>
									<Text class='text-muted-foreground' web={{element: 'p'}}>
										{selectedNode.value.note}
									</Text>
								</If>
							</View>
						</If>
					</>
				}
			>
				<Text class='py-6 text-center text-xs text-muted-foreground'>{store.getTranslation('chat.interactive_ui.no_data')}</Text>
			</If>
			<ShadDialog
				open={isExpanded.value}
				onUpdateOpen={($value: any) => {
					isExpanded.value = $value;
				}}
			>
				<ShadDialogContent class='flex h-[80vh] max-w-5xl flex-col gap-0 p-0'>
					<ShadDialogHeader class='border-b border-border px-4 py-3'>
						<ShadDialogTitle class='text-sm font-semibold'>
							<Text>{str('title') || store.getTranslation('chat.interactive_ui.diagram_title')}</Text>
						</ShadDialogTitle>
					</ShadDialogHeader>
					<View class='block min-h-0 flex-1'>
						<FlowCanvas nodes={layout.value.nodes} edges={layout.value.edges} selected={selectedId.value} selectable onSelect={onSelect} />
					</View>
					<If when={selectedNode.value}>
						<View class='block space-y-1 border-t border-border bg-muted/30 px-4 py-2.5 text-xs'>
							<Text class='font-semibold text-foreground' web={{element: 'p'}}>
								{selectedNode.value.title}
							</Text>
							<If when={selectedNode.value.subtitle}>
								<Text class='text-muted-foreground' web={{element: 'p'}}>
									{selectedNode.value.subtitle}
								</Text>
							</If>
							<If when={selectedNode.value.note}>
								<Text class='text-muted-foreground' web={{element: 'p'}}>
									{selectedNode.value.note}
								</Text>
							</If>
						</View>
					</If>
				</ShadDialogContent>
			</ShadDialog>
		</View>
	);
}
