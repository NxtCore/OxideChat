import {View} from 'nsh';
import {withDefaults, renderSlot} from '../../lib/vue';
import {cx} from '../../lib/utils';
import SettingsPageHeader from './PageHeader';
import SettingsSaveBar from './SaveBar';
import type {SettingsForm} from '../../composables/useSettingsForm';
import type {ComponentProps} from '../../lib/vue';

export default function SettingsPage(__props: {title?: string; description?: string; form?: SettingsForm} & ComponentProps) {
	const props = withDefaults(__props, {
		title: undefined,
		description: undefined,
		form: undefined,
	});

	return (
		<View class={cx('shrink min-w-auto flex flex-1 flex-col px-3 py-2', props.form?.isDirty ? 'max-lg:pb-20' : '', props.class)}>
			<If when={props.title}>
				<SettingsPageHeader
					title={props.title}
					description={props.description}
					leadingSlot={props.leadingSlot ? () => <>{renderSlot(props.leadingSlot)}</> : undefined}
					actionsSlot={props.actionsSlot ? () => <>{renderSlot(props.actionsSlot)}</> : undefined}
				/>
			</If>
			<View class='block w-full flex-1'>{renderSlot(props.children)}</View>
			<If when={props.form}>
				<SettingsSaveBar form={props.form} />
			</If>
		</View>
	);
}
