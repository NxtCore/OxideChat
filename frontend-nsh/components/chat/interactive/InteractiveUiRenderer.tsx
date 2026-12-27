import {View} from 'nsh';
import {useEmit} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import type {UiNode} from '../../../../frontend/utils/interactiveUi';
import type {InteractiveActionEvent, InteractiveUiHost} from '../../../composables/useInteractiveUiHost';
import InteractiveUiChildren from './InteractiveUiChildren';
import {InteractiveHost} from '../../../composables/useInteractiveUiHost';
import {toRef, computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function ChatInteractiveUiRenderer(
	props: {
		nodes: UiNode[];
		state: Record<string, unknown>;
		initialState: Record<string, unknown>;
		disabled?: boolean;
		path?: string;
	} & ComponentProps
) {
	const emit = useEmit(props);

	const host: InteractiveUiHost = {
		state: toRef(props, 'state'),
		initialState: toRef(props, 'initialState'),
		disabled: computed(() => props.disabled ?? false),
		updateState: (patch, immediate) => emit('update-state', patch, immediate),
		action: event => emit('action', event),
	};

	return (
		<InteractiveHost.Provider value={host}>
			<View class={cx('shrink min-w-auto block not-prose my-3 w-full max-w-3xl space-y-3', props.class)} testID='interactive-ui'>
				<InteractiveUiChildren nodes={props.nodes} path={props.path || 'root'} />
			</View>
		</InteractiveHost.Provider>
	);
}
