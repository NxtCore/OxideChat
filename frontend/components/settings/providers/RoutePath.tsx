import {View, Text} from 'nsh';
import {cx} from '../../../lib/utils';
import {ShadInput} from '../../../ui';
import {useMainStore} from '../../../stores';
import type {ProviderSetup} from '../../../composables/useProviderSetup';
import type {Protocol} from '../../../../legacy/types/generated/Protocol';
import {UPSTREAM_PATHS} from '../../../../legacy/types/generated/protocols';
import {computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsProvidersRoutePath(props: {setup: ProviderSetup; protocol: Protocol; edit: boolean} & ComponentProps) {
	const store = useMainStore();
	const usual = computed(() => UPSTREAM_PATHS[props.protocol]);
	const native = computed(() => props.setup.servedProtocols.includes(props.protocol));
	const veo = computed(() => props.protocol === 'videos' && props.setup.form.kind === 'GOOGLE' && usual.value in props.setup.form.paths);
	const base = computed(() => props.setup.baseUrl.replace(/\/+$/, ''));

	return (
		<View class='shrink min-w-auto flex min-w-0 flex-1 items-center gap-2'>
			<If
				when={props.setup.ownApi.includes(props.protocol) && !veo.value}
				else={
					<If
						when={props.edit && (native.value || veo.value) && props.protocol !== 'stored_responses'}
						else={
							<Text class={cx('shrink truncate font-mono text-xs', native.value ? 'text-foreground' : 'text-muted-foreground/60')}>
								{props.setup.upstreamUrl(props.protocol)}
							</Text>
						}
					>
						<Text class='hidden max-w-56 shrink truncate font-mono text-xs text-muted-foreground lg:inline'>{base.value}</Text>
						<ShadInput
							class='h-8 font-mono text-xs'
							id={`provider-path-${props.protocol}`}
							modelValue={props.setup.form.paths[usual.value]}
							onUpdateModelValue={($value: any) => {
								props.setup.form.paths[usual.value] = $value;
							}}
							type='text'
							placeholder={usual.value}
							accessibilityLabel={store.getTranslation(`developer.protocol.${props.protocol}`)}
							testID={`provider-path-${props.protocol}`}
						/>
					</If>
				}
			></If>
		</View>
	);
}
