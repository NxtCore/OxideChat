import {View} from 'nsh';
import {withDefaults} from '../lib/vue';
import {cx} from '../lib/utils';
import {HtmlImg, Markup} from '../ui/html';
import {Bot} from '../lib/icons';
import {sanitizeSvg} from '../../frontend/utils/sanitizeSvg';
import {useIconsStore} from '../stores/icons';
import {computed} from '../lib/vue';
import type {ComponentProps} from '../lib/vue';

const cache = new Map<string, string>();

/** Provider icons come from the server as SVG text; each is sanitized once. */
function sanitized(svg: string): string {
	let html = cache.get(svg);
	if (html === undefined) {
		html = sanitizeSvg(svg);
		cache.set(svg, html);
	}
	return html;
}

export default function ModelIcon(
	__props: {
		/** The model's own icon, which wins over its provider's. */
		icon?: string | null;
		provider?: string;
		modelId?: string;
		size?: string;
		/** Shows a generic icon when neither the model nor its provider has one. */
		fallback?: boolean;
	} & ComponentProps
) {
	const props = withDefaults(__props, {icon: null, provider: undefined, modelId: undefined, size: 'h-5 w-5', fallback: true});

	const iconStore = useIconsStore();
	const providerIcon = computed(() => iconStore.getProviderIcon(props.provider, props.modelId));

	return (
		<If
			when={props.icon}
			else={
				<If
					when={providerIcon.value?.type === 'svg'}
					else={
						<If
							when={providerIcon.value?.type === 'png'}
							else={
								<If when={props.fallback}>
									<Bot class={cx('shrink-0', props.size)} />
								</If>
							}
						>
							<View class={cx('shrink min-w-auto flex shrink-0 items-center justify-center', props.size, props.class)}>
								<HtmlImg class='shrink min-w-auto' src={providerIcon.value.icon} alt='' />
							</View>
						</If>
					}
				>
					<Markup
						class={cx('shrink min-w-auto flex shrink-0 items-center justify-center [&>svg]:h-full [&>svg]:w-full', props.size, props.class)}
						html={sanitized(providerIcon.value.icon)}
					/>
				</If>
			}
		>
			<HtmlImg class={cx('shrink min-w-auto shrink-0 rounded-md bg-muted object-cover', props.size, props.class)} src={props.icon} alt='' />
		</If>
	);
}
