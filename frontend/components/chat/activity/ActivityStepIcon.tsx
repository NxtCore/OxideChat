import {withDefaults, Dynamic} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import ModelIcon from '../../ModelIcon';
import type {ActivityStep} from '../../../utils/chatActivity';
import type {ComponentProps} from '../../../lib/vue';

export default function ChatActivityStepIcon(__props: {step: ActivityStep; size?: string} & ComponentProps) {
	const props = withDefaults(__props, {size: 'h-3.5 w-3.5'});

	return (
		<If when={props.step.agent?.model} else={<Dynamic class={cx(props.size, props.class)} is={props.step.icon} accessibilityElementsHidden />}>
			<ModelIcon
				class={props.class}
				icon={props.step.agent.model.icon}
				provider={props.step.agent.model.provider?.name}
				modelId={props.step.agent.model.model_id}
				size={props.size}
			/>
		</If>
	);
}
