import {View, Text} from 'nsh';
import {withDefaults, expose, each, Dynamic} from '../lib/vue';
import {cx} from '../lib/utils';
import {ShadProgressBar} from '../ui';
import {computed} from '../lib/vue';
import {CheckCircle2, Circle} from '../lib/icons';
import {useMainStore} from '../stores';
import type {ComponentProps} from '../lib/vue';

interface Props {
	password: string;
	showRequirements?: boolean;
}

export default function PasswordStrengthIndicator(__props: Props & ComponentProps) {
	const store = useMainStore();

	const props = withDefaults(__props, {
		showRequirements: true,
	});

	// Password requirements matching server-side validation
	const MIN_LENGTH = 8;
	const MAX_LENGTH = 128;

	const requirements = computed(() => [
		{
			key: 'length',
			label: store.getTranslation('auth.password.min_length', {min: MIN_LENGTH.toString()}),
			met: props.password.length >= MIN_LENGTH,
		},
		{
			key: 'maxLength',
			label: store.getTranslation('auth.password.max_length', {max: MAX_LENGTH.toString()}),
			met: props.password.length > 0 && props.password.length <= MAX_LENGTH,
		},
		{
			key: 'uppercase',
			label: store.getTranslation('auth.password.uppercase'),
			met: /[A-Z]/.test(props.password),
		},
		{
			key: 'lowercase',
			label: store.getTranslation('auth.password.lowercase'),
			met: /[a-z]/.test(props.password),
		},
		{
			key: 'digit',
			label: store.getTranslation('auth.password.digit'),
			met: /\d/.test(props.password),
		},
		{
			key: 'special',
			label: store.getTranslation('auth.password.special'),
			met: /[^a-zA-Z0-9]/.test(props.password),
		},
	]);

	// Filter out max length for display (it's always met unless user types >128 chars)
	const displayRequirements = computed(() => requirements.value.filter(r => r.key !== 'maxLength' || props.password.length > MAX_LENGTH));

	const metCount = computed(() => requirements.value.filter(r => r.met).length);
	const totalRequirements = computed(() => requirements.value.length);

	const strengthPercentage = computed(() => {
		if (props.password.length === 0) return 0;
		return (metCount.value / totalRequirements.value) * 100;
	});

	const strengthLevel = computed(() => {
		const percentage = strengthPercentage.value;
		if (percentage === 0) return 'none';
		if (percentage <= 33) return 'weak';
		if (percentage <= 66) return 'fair';
		if (percentage < 100) return 'good';
		return 'strong';
	});

	const strengthBarClass = computed(() => {
		switch (strengthLevel.value) {
			case 'weak':
				return 'bg-destructive';
			case 'fair':
				return 'bg-warning/60';
			case 'good':
				return 'bg-warning';
			case 'strong':
				return 'bg-success';
			default:
				return 'bg-muted';
		}
	});

	const strengthTextClass = computed(() => {
		switch (strengthLevel.value) {
			case 'weak':
				return 'text-destructive';
			case 'fair':
				return 'text-warning';
			case 'good':
				return 'text-warning';
			case 'strong':
				return 'text-success';
			default:
				return 'text-muted-foreground';
		}
	});
	// Expose validation status for parent components
	const isValid = computed(() => metCount.value === totalRequirements.value);

	expose(__props, {
		isValid,
		metCount,
		totalRequirements,
	});

	return (
		<View class='shrink min-w-auto password-strength-indicator flex flex-col gap-2'>
			<View class='shrink flex items-center gap-2'>
				<ShadProgressBar
					class='h-2 flex-1'
					value={strengthPercentage.value}
					label={store.getTranslation('auth.password.strength_label')}
					valueText={store.getTranslation('auth.password.strength_value', {
						level: store.getTranslation(`auth.password.strength_${strengthLevel.value}`),
						met: metCount.value,
						total: totalRequirements.value,
					})}
					barClass={strengthBarClass.value}
				/>
			</View>
			<If when={props.showRequirements}>
				<View class='shrink grid grid-cols-2 gap-1 text-xs'>
					<Each of={each(requirements.value)} key={req => req.key}>
						{req => (
							<View class={cx('shrink flex items-center gap-1.5 transition-colors duration-200', req().met ? 'text-success' : 'text-muted-foreground')}>
								<Dynamic
									class={cx('size-3.5 shrink-0', req().met ? '' : 'opacity-50')}
									is={req().met ? CheckCircle2 : Circle}
									accessibilityElementsHidden
								/>
								<View class='shrink min-w-auto block'>
									<Text class={cx('sr-only')}>{store.getTranslation(req().met ? 'auth.password.met' : 'auth.password.not_met')}: </Text>
									<Text>{req().label}</Text>
								</View>
							</View>
						)}
					</Each>
				</View>
			</If>
		</View>
	);
}
