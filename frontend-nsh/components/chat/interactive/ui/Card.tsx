import {Text} from 'nsh';
import {ShadCard, ShadCardHeader, ShadCardTitle, ShadCardDescription, ShadCardContent} from '../../../../ui';
import type {UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiCard(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {str} = useInteractiveUiNode(() => props.node);

	return (
		<ShadCard class='gap-3 py-4' testID='interactive-card'>
			<If when={str('title') || str('description')}>
				<ShadCardHeader class='px-4 py-0'>
					<If when={str('title')}>
						<ShadCardTitle class='text-base'>
							<Text>{str('title')}</Text>
						</ShadCardTitle>
					</If>
					<If when={str('description')}>
						<ShadCardDescription>
							<Text>{str('description')}</Text>
						</ShadCardDescription>
					</If>
				</ShadCardHeader>
			</If>
			<ShadCardContent class='space-y-3 px-4 py-0'>
				<InteractiveUiChildren nodes={props.node.children} path={props.path} />
			</ShadCardContent>
		</ShadCard>
	);
}
