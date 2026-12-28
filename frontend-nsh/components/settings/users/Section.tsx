import {View, Text} from 'nsh';
import {withDefaults, renderSlot} from '../../../lib/vue';
import {NuxtLink} from '../../../lib/nuxt';
import {ArrowRight} from '../../../lib/icons';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsUsersSection(
	__props: {title: string; description?: string; to?: string; linkLabel?: string; emptyTitle?: string; emptyHint?: string; testId?: string} & ComponentProps
) {
	const props = withDefaults(__props, {
		description: undefined,
		to: undefined,
		linkLabel: undefined,
		emptyTitle: undefined,
		emptyHint: undefined,
		testId: 'user-section',
	});

	return (
		<View class='shrink min-w-auto block space-y-3' testID={props.testId} classList={props.classList} web={{element: 'section'}}>
			<View class='flex flex-wrap items-start justify-between gap-x-6 gap-y-1'>
				<View class='block min-w-0 flex-1 basis-64'>
					<Text class='text-base font-semibold text-foreground' role='header' accessibilityLevel={3}>
						{props.title}
					</Text>
					<If when={props.description}>
						<Text class='mt-1 max-w-prose text-xs text-muted-foreground' web={{element: 'p'}}>
							{props.description}
						</Text>
					</If>
				</View>
				<If when={props.to}>
					<NuxtLink
						class='inline-flex shrink-0 items-center gap-1 rounded-sm text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'
						to={props.to}
						testID={`${props.testId}-link`}
					>
						<Text>{props.linkLabel}</Text>
						<ArrowRight class='h-3.5 w-3.5' />
					</NuxtLink>
				</If>
			</View>
			<If when={props.emptyTitle} else={<>{renderSlot(props.children)}</>}>
				<View class='block rounded-lg border border-dashed border-border px-4 py-6 text-center' testID={`${props.testId}-empty`}>
					<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
						{props.emptyTitle}
					</Text>
					<If when={props.emptyHint}>
						<Text class='mx-auto mt-1 max-w-prose text-xs text-muted-foreground' web={{element: 'p'}}>
							{props.emptyHint}
						</Text>
					</If>
				</View>
			</If>
		</View>
	);
}
