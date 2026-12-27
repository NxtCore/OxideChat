import UiAccordion from './ui/Accordion';
import UiBadge from './ui/Badge';
import UiBox from './ui/Box';
import UiButton from './ui/Button';
import UiCallout from './ui/Callout';
import UiCard from './ui/Card';
import UiChart from './ui/Chart';
import UiCheckbox from './ui/Checkbox';
import UiChecklist from './ui/Checklist';
import UiChoiceCards from './ui/ChoiceCards';
import UiDiagram from './ui/Diagram';
import UiDivider from './ui/Divider';
import UiFlashcards from './ui/Flashcards';
import UiForm from './ui/Form';
import UiHeading from './ui/Heading';
import UiInput from './ui/Input';
import UiMetric from './ui/Metric';
import UiProgress from './ui/Progress';
import UiQuiz from './ui/Quiz';
import UiSegmented from './ui/Segmented';
import UiSelect from './ui/Select';
import UiShow from './ui/Show';
import UiSlider from './ui/Slider';
import UiSwitch from './ui/Switch';
import UiTable from './ui/Table';
import UiTabs from './ui/Tabs';
import UiText from './ui/Text';
import UiTimeline from './ui/Timeline';
import UiUI from './ui/UI';
import {Text} from 'nsh';
import {Dynamic} from '../../../lib/vue';
import {Markup} from '../../../ui/html';
import type {Component} from '../../../lib/vue';
import {evaluateExpression, type UiNode} from '../../../../frontend/utils/interactiveUi';
import {useInteractiveUiHost} from '../../../composables/useInteractiveUiHost';
import {useMarkdown} from '../../../composables/useMarkdown';
import {computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function ChatInteractiveUiNode(props: {node: UiNode; path: string} & ComponentProps) {
	const VIEWS: Record<string, Component> = {
		Accordion: UiAccordion,
		Badge: UiBadge,
		Box: UiBox,
		Button: UiButton,
		Callout: UiCallout,
		Card: UiCard,
		Chart: UiChart,
		Checkbox: UiCheckbox,
		Checklist: UiChecklist,
		ChoiceCards: UiChoiceCards,
		Diagram: UiDiagram,
		Divider: UiDivider,
		Flashcards: UiFlashcards,
		Form: UiForm,
		Heading: UiHeading,
		Input: UiInput,
		Metric: UiMetric,
		Progress: UiProgress,
		Quiz: UiQuiz,
		Segmented: UiSegmented,
		Select: UiSelect,
		Show: UiShow,
		Slider: UiSlider,
		Switch: UiSwitch,
		Table: UiTable,
		Tabs: UiTabs,
		Text: UiText,
		Timeline: UiTimeline,
		UI: UiUI,
	};

	const host = useInteractiveUiHost();
	const {renderComplete} = useMarkdown();

	const view = computed(() => (props.node.kind === 'element' ? VIEWS[props.node.tag] : undefined));

	const textHtml = computed(() => {
		if (props.node.kind !== 'text') return '';
		const text = props.node.text.trim();
		return text.includes('\n') ? renderComplete(text) : '';
	});

	const exprDisplay = computed(() => {
		if (props.node.kind !== 'expr') return '';
		const res = evaluateExpression(props.node.source, host.state.value);
		if (!res.ok || res.value === null || res.value === undefined) return '';
		return String(res.value);
	});

	return (
		<If
			when={props.node.kind === 'text' && textHtml.value}
			else={
				<If
					when={props.node.kind === 'text'}
					else={
						<If
							when={props.node.kind === 'expr'}
							else={
								<If when={view.value}>
									<Dynamic is={view.value} node={props.node} path={props.path} />
								</If>
							}
						>
							<Text>{exprDisplay.value}</Text>
						</If>
					}
				>
					<If when={props.node.text.trim()}>
						<Text>{props.node.text}</Text>
					</If>
				</If>
			}
		>
			<Markup class='shrink min-w-auto prose prose-sm dark:prose-invert max-w-none' html={textHtml.value} />
		</If>
	);
}
