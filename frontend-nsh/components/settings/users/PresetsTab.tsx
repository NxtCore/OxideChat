import {View, Text} from 'nsh';
import {attributes} from '../../../lib/page-parts';
import {each} from '../../../lib/vue';
import {HtmlImg} from '../../../ui/html';
import SettingsUsersSection from './Section';
import {Wand2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {AdminPresetResponse} from '../../../../frontend/types/presets';
import type {UserTeamResponse} from '../../../../frontend/types/users';
import {presetScopeLabel} from '../../../../frontend/utils/presets';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsUsersPresetsTab(props: {presets: AdminPresetResponse[]; userId: string; teams: UserTeamResponse[]} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`settings.user_detail.${key}`);

	function sourceOf(preset: AdminPresetResponse): string {
		const own = preset.scope === 'personal' && preset.owner?.id === props.userId;
		const team = preset.scope === 'team' && props.teams.some(member => member.id === preset.team?.id);
		return presetScopeLabel({...preset, shared: !own && !team && preset.scope !== 'installation'}, store.getTranslation);
	}

	return (
		<SettingsUsersSection
			classList={props.classList}
			title={t('presets_title')}
			description={t('presets_description')}
			to='/settings/presets?tab=all'
			linkLabel={t('manage_presets')}
			emptyTitle={props.presets.length ? undefined : t('presets_empty')}
			emptyHint={t('presets_empty_hint')}
			testId='user-presets'
		>
			<View class='block rounded-lg border border-border bg-card' web={{element: 'ul'}}>
				<Each of={each(props.presets)} key={preset => preset.id}>
					{preset => (
						<View
							class='border-b border-border last:border-b-0 flex items-center gap-4 px-4 py-3'
							testID='user-preset'
							{...attributes({'data-preset-key': preset().key})}
							web={{element: 'li'}}
						>
							<View class='flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-primary/10'>
								<If when={preset().icon} else={<Wand2 class='h-4 w-4 text-primary' />}>
									<HtmlImg class='shrink h-full w-full object-cover' src={preset().icon} alt='' />
								</If>
							</View>
							<View class='block min-w-0 flex-1'>
								<View class='flex flex-wrap items-center gap-2'>
									<Text class='shrink truncate text-sm font-medium text-foreground'>{preset().name}</Text>
									<Text class='shrink min-w-auto rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary' testID='user-preset-source'>
										{sourceOf(preset())}
									</Text>
									<If when={!preset().is_enabled}>
										<Text class='shrink min-w-auto rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground'>{t('preset_off')}</Text>
									</If>
								</View>
								<Text class='truncate font-mono text-xs text-muted-foreground' web={{element: 'p'}}>
									{preset().key}
									<If when={preset().base_model_name}>
										{' · '}
										{preset().base_model_name}
									</If>
								</Text>
							</View>
						</View>
					)}
				</Each>
			</View>
		</SettingsUsersSection>
	);
}
