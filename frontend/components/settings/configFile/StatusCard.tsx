import {Text, View} from 'nsh';
import {each} from '../../../lib/vue';
import {ShadBadge} from '../../../ui';
import {useMainStore} from '../../../stores';
import Problems from './Problems';
import type {ConfigFileStatus} from '../../../../legacy/types/generated/ConfigFileStatus';

/** The configuration file the server started with and what came of it. */
export default function SettingsConfigFileStatusCard(props: {status: ConfigFileStatus}) {
	const store = useMainStore();
	const t = (key: string, params?: Record<string, string>) => store.getTranslation(`settings.config_file.${key}`, params);
	const hint = () => {
		const file = props.status.file;
		if (file?.problems.some(problem => problem.severity === 'error')) return t('state_hint.invalid');
		return file && file.state !== 'current' ? t(`state_hint.${file.state}`) : '';
	};

	return (
		<View class='space-y-4 rounded-lg border border-border bg-card p-4' testID='config-file-status'>
			<Text class='text-sm font-medium text-foreground' web={{element: 'h2'}}>
				{t('status_title')}
			</Text>
			<If
				when={props.status.file}
				else={
					<Text class='text-sm text-muted-foreground' testID='config-file-none' web={{element: 'p'}}>
						{t('none')}
					</Text>
				}
			>
				<View class='space-y-1'>
					<View class='flex flex-wrap items-center gap-2'>
						<Text class='shrink break-all font-mono text-sm text-foreground' testID='config-file-path'>
							{props.status.file?.path}
						</Text>
						<ShadBadge variant={props.status.file?.state === 'current' ? 'outline' : 'secondary'} testID='config-file-state'>
							<Text class='shrink min-w-auto'>{t(`state.${props.status.file?.state}`)}</Text>
						</ShadBadge>
					</View>
					<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
						{t('loaded_at', {date: store.formatDate(props.status.file?.loaded_at, 'L LT')})}
					</Text>
				</View>
				<If when={hint()}>
					<Text class='text-sm text-warning' role='status' testID='config-file-state-hint' web={{element: 'p'}}>
						{hint()}
					</Text>
				</If>
				<If when={props.status.file?.problems.length}>
					<View class='space-y-2'>
						<Text class='text-sm font-medium text-foreground' web={{element: 'h3'}}>
							{t('problems_title')}
						</Text>
						<Problems problems={props.status.file?.problems ?? []} testID='config-file-problems' />
					</View>
				</If>
				<If when={props.status.unknown.length}>
					<View class='space-y-2' testID='config-file-unknown'>
						<Text class='text-sm font-medium text-foreground' web={{element: 'h3'}}>
							{t('unknown_title')}
						</Text>
						<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
							{t('unknown_hint')}
						</Text>
						<Each of={each(props.status.unknown)} key={unknown => unknown.name}>
							{unknown => (
								<View class='space-y-0.5'>
									<Text class='break-all font-mono text-xs text-foreground' web={{element: 'code'}}>
										{unknown().name}
									</Text>
									<Text class='break-words font-mono text-xs text-muted-foreground' web={{element: 'code'}}>
										{unknown().places.join(', ')}
									</Text>
								</View>
							)}
						</Each>
					</View>
				</If>
				<If when={props.status.file?.warnings.length}>
					<View class='space-y-2' testID='config-file-warnings'>
						<Text class='text-sm font-medium text-foreground' web={{element: 'h3'}}>
							{t('warnings_title')}
						</Text>
						<Each of={each(props.status.file?.warnings ?? [])} key={warning => warning}>
							{warning => (
								<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
									{warning()}
								</Text>
							)}
						</Each>
					</View>
				</If>
				<If when={props.status.managed.length}>
					<View class='space-y-2' testID='config-file-managed'>
						<Text class='text-sm font-medium text-foreground' web={{element: 'h3'}}>
							{t('managed_title')}
						</Text>
						<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
							{t('managed_hint')}
						</Text>
						<View class='divide-y divide-border rounded-md border border-border'>
							<Each of={each(props.status.managed)} key={managed => managed.section}>
								{managed => (
									<View class='flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2'>
										<Text class='w-44 shrink-0 font-mono text-xs text-foreground' web={{element: 'code'}}>
											{managed().section}
										</Text>
										<Text class='min-w-0 flex-1 basis-48 break-words font-mono text-xs text-muted-foreground' web={{element: 'code'}}>
											{managed().keys.join(', ')}
										</Text>
									</View>
								)}
							</Each>
						</View>
					</View>
				</If>
			</If>
		</View>
	);
}
