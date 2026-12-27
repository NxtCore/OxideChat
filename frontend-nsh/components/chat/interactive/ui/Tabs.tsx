import {Text} from 'nsh';
import {each} from '../../../../lib/vue';
import {ShadTabs, ShadTabsList, ShadTabsTrigger, ShadTabsContent} from '../../../../ui';
import {asString, resolveProps, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed, ref} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiTabs(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {host, str, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

	const tabs = computed(() =>
		props.node.children
			.filter((c): c is UiElementNode => c.kind === 'element' && c.tag === 'Tab')
			.map((tab, idx) => {
				const tp = resolveProps(tab.props, host.state.value);
				const value = asString(tp.value, `tab-${idx}`);
				return {value, label: asString(tp.label, value), node: tab};
			})
	);

	const local = ref('');
	const active = computed(() => {
		if (typeof bound.value === 'string' && bound.value) return bound.value;
		if (local.value) return local.value;
		return str('defaultValue') || tabs.value[0]?.value || '';
	});

	function onChange(val: string | number) {
		local.value = String(val);
		if (bindKey.value) setBound(local.value, true);
	}

	return (
		<ShadTabs class='w-full' modelValue={active.value} onUpdateModelValue={onChange}>
			<ShadTabsList>
				<Each of={each(tabs.value)} key={tab => tab.value}>
					{tab => (
						<ShadTabsTrigger value={tab().value}>
							<Text class='shrink min-w-auto'>{tab().label}</Text>
						</ShadTabsTrigger>
					)}
				</Each>
			</ShadTabsList>
			<Each of={each(tabs.value)} key={(tab, tIdx) => tab.value}>
				{(tab, tIdx) => (
					<ShadTabsContent class='mt-3 space-y-3' value={tab().value}>
						<InteractiveUiChildren nodes={tab().node.children} path={`${props.path}-tab-${tIdx()}`} />
					</ShadTabsContent>
				)}
			</Each>
		</ShadTabs>
	);
}
