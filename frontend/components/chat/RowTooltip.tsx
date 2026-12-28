import {Text} from 'nsh';
import {renderSlot} from '../../lib/vue';
import {ShadTooltip as Tooltip, ShadTooltipContent as TooltipContent, ShadTooltipTrigger as TooltipTrigger} from '../../ui';
import type {ComponentProps} from '../../lib/vue';

export default function ChatRowTooltip(props: {text: string; active: boolean} & ComponentProps) {
	return (
		<If when={props.active} else={<>{renderSlot(props.children)}</>}>
			<Tooltip>
				<TooltipTrigger asChild>{renderSlot(props.children)}</TooltipTrigger>
				<TooltipContent>
					<Text web={{element: 'p'}}>{props.text}</Text>
				</TooltipContent>
			</Tooltip>
		</If>
	);
}
