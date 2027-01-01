import {Text, View} from 'nsh';
import {each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {useMainStore} from '../../../stores';
import type {ConfigFileProblem} from '../../../../legacy/types/generated/ConfigFileProblem';

/** What is wrong with a configuration file, in the order of the file. */
export default function SettingsConfigFileProblems(props: {problems: ConfigFileProblem[]; testID: string}) {
	const store = useMainStore();
	const t = (key: string, params?: Record<string, string>) => store.getTranslation(`settings.config_file.${key}`, params);

	return (
		<View class='divide-y divide-border rounded-md border border-border' role='list' testID={props.testID}>
			<Each of={each(props.problems)} key={problem => `${problem.line}:${problem.column}:${problem.path}:${problem.code}`}>
				{problem => (
					<View class='space-y-1 px-3 py-2' role='listitem'>
						<View class='flex flex-wrap items-baseline gap-x-2 gap-y-1'>
							<Text class={cx('shrink min-w-auto text-xs font-medium', problem().severity === 'error' ? 'text-destructive' : 'text-warning')}>
								{t(problem().severity === 'error' ? 'problem_error' : 'problem_warning')}
							</Text>
							<Text class='shrink min-w-auto text-xs text-muted-foreground'>{t('problem_line', {line: String(problem().line)})}</Text>
							<Text class='shrink break-all font-mono text-xs text-foreground' web={{element: 'code'}}>
								{problem().path}
							</Text>
						</View>
						<Text class='text-sm text-foreground' web={{element: 'p'}}>
							{problem().message}
						</Text>
						<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
							{problem().fix}
						</Text>
					</View>
				)}
			</Each>
		</View>
	);
}
