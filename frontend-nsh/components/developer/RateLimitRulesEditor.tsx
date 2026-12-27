import {View, Text} from 'nsh';
import {useModel, each} from '../../lib/vue';
import {ShadButton, ShadLabel, ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem, ShadInput} from '../../ui';
import {Plus, Trash2} from '../../lib/icons';
import {useMainStore} from '../../stores';
import type {DeveloperKeyRule} from '../../../frontend/types/developer';
import type {ComponentProps} from '../../lib/vue';

export default function DeveloperRateLimitRulesEditor(props: ComponentProps) {
	const rules = useModel<DeveloperKeyRule[]>(props, 'modelValue', {required: true});
	const store = useMainStore();

	function addRule() {
		rules.value.push({route_class: 'inference', metric: 'requests', capacity: 60, refill_period_seconds: 60});
	}

	return (
		<>
			<If when={!rules.value.length}>
				<Text class='rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
					{store.getTranslation('developer.limits.empty')}
				</Text>
			</If>
			<Each of={each(rules.value)} key={(rule, index) => index}>
				{(rule, index) => (
					<View class='grid grid-cols-2 gap-2 rounded-md border border-border p-3 sm:grid-cols-[1fr_1fr_1fr_1fr_auto]'>
						<View class='shrink block space-y-1'>
							<ShadLabel class='text-xs'>
								<Text class='shrink min-w-auto'>{store.getTranslation('developer.limits.route_class')}</Text>
							</ShadLabel>
							<ShadSelect
								modelValue={rule().route_class}
								onUpdateModelValue={($value: any) => {
									rule().route_class = $value;
								}}
							>
								<ShadSelectTrigger class='w-full'>
									<ShadSelectValue />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<ShadSelectItem value='inference'>
										<Text>{store.getTranslation('developer.limits.class_inference')}</Text>
									</ShadSelectItem>
									<ShadSelectItem value='utility'>
										<Text>{store.getTranslation('developer.limits.class_utility')}</Text>
									</ShadSelectItem>
								</ShadSelectContent>
							</ShadSelect>
						</View>
						<View class='shrink block space-y-1'>
							<ShadLabel class='text-xs'>
								<Text class='shrink min-w-auto'>{store.getTranslation('developer.limits.metric')}</Text>
							</ShadLabel>
							<ShadSelect
								modelValue={rule().metric}
								onUpdateModelValue={($value: any) => {
									rule().metric = $value;
								}}
							>
								<ShadSelectTrigger class='w-full'>
									<ShadSelectValue />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<ShadSelectItem value='requests'>
										<Text>{store.getTranslation('developer.limits.metric_requests')}</Text>
									</ShadSelectItem>
									<ShadSelectItem value='tokens'>
										<Text>{store.getTranslation('developer.limits.metric_tokens')}</Text>
									</ShadSelectItem>
								</ShadSelectContent>
							</ShadSelect>
						</View>
						<View class='shrink block space-y-1'>
							<ShadLabel class='text-xs'>
								<Text class='shrink min-w-auto'>{store.getTranslation('developer.limits.capacity')}</Text>
							</ShadLabel>
							<ShadInput
								modelValue={rule().capacity}
								onUpdateModelValue={($value: any) => {
									rule().capacity = $value === '' ? '' : Number($value);
								}}
								type='number'
								min='1'
							/>
						</View>
						<View class='shrink block space-y-1'>
							<ShadLabel class='text-xs'>
								<Text class='shrink min-w-auto'>{store.getTranslation('developer.limits.period')}</Text>
							</ShadLabel>
							<ShadInput
								modelValue={rule().refill_period_seconds}
								onUpdateModelValue={($value: any) => {
									rule().refill_period_seconds = $value === '' ? '' : Number($value);
								}}
								type='number'
								min='1'
							/>
						</View>
						<View class='shrink flex items-end'>
							<ShadButton
								variant='ghost'
								size='icon'
								accessibilityLabel={store.getTranslation('common.remove')}
								onClick={() => {
									rules.value.splice(index(), 1);
								}}
							>
								<Trash2 class='h-4 w-4' />
							</ShadButton>
						</View>
					</View>
				)}
			</Each>
			<Text>
				<ShadButton variant='outline' size='sm' onClick={addRule}>
					<Plus class='h-4 w-4' />
					<Text class='shrink min-w-auto'>{store.getTranslation('developer.limits.add')}</Text>
				</ShadButton>
			</Text>
		</>
	);
}
