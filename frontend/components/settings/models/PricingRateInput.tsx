import {View, Text} from 'nsh';
import {useModel} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {ShadLabel, ShadInput} from '../../../ui';
import {useMainStore} from '../../../stores';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsModelsPricingRateInput(props: {field: string; testid: string} & ComponentProps) {
	const model = useModel<string>(props, 'modelValue', {required: true});
	const store = useMainStore();

	return (
		<View class={cx('shrink min-w-auto block space-y-1', props.class)}>
			<ShadLabel class='text-xs' for={props.testid}>
				<Text class='shrink min-w-auto'>{store.getTranslation(`pricing.rate.${props.field}`)}</Text>
			</ShadLabel>
			<ShadInput
				id={props.testid}
				modelValue={model.value}
				onUpdateModelValue={($value: any) => {
					model.value = $value;
				}}
				type='number'
				min='0'
				step='any'
				placeholder={store.getTranslation('pricing.inherit')}
				testID={props.testid}
			/>
		</View>
	);
}
