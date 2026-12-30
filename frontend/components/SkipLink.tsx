import {cx} from '../lib/utils';
import {Text} from 'nsh';
import {withDefaults} from '../lib/vue';
import {HtmlA} from '../ui/html';
import {useMainStore} from '../stores';
import {computed} from '../lib/vue';
import type {ComponentProps} from '../lib/vue';

export default function SkipLink(
	__props: {
		target?: string;
		label?: string;
	} & ComponentProps
) {
	const props = withDefaults(__props, {
		target: '#main-content',
		label: undefined,
	});

	const store = useMainStore();
	const text = computed(() => {
		if (props.label) return props.label;
		const translated = store.getTranslation('accessibility.skip_to_content');
		return translated === 'accessibility.skip_to_content' ? 'Skip to main content' : translated;
	});

	return (
		<HtmlA
			class={cx(
				'shrink min-w-auto sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-lg focus:ring-2 focus:ring-ring focus:outline-none'
			)}
			href={props.target}
		>
			<Text>{text.value}</Text>
		</HtmlA>
	);
}
