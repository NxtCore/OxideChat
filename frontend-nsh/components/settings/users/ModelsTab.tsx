import {View, Text} from 'nsh';
import {each, Dynamic} from '../../../lib/vue';
import SettingsUsersSection from './Section';
import {NuxtLink} from '../../../lib/nuxt';
import {Bot, ChevronRight, Cpu, Layers} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {ADMIN_PROVIDERS_VIEW} from '../../../../frontend/types/generated/permissions';
import type {UserModelAccessResponse} from '../../../../frontend/types/generated/UserModelAccessResponse';
import type {UserModelGrant} from '../../../../frontend/types/users';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsUsersModelsTab(props: {access: UserModelAccessResponse} & ComponentProps) {
	const ICONS = {all: Layers, provider: Cpu, model: Bot};

	const store = useMainStore();
	const t = (key: string, args?: Record<string, string | number>) => store.getTranslation(`settings.user_detail.${key}`, args);

	function titleOf(grant: UserModelGrant): string {
		if (grant.kind === 'all') return t('grant_all');
		const name = grant.target?.name ?? '';
		return grant.kind === 'provider' ? t('grant_provider', {name}) : name;
	}

	function linkOf(grant: UserModelGrant): string {
		if (grant.kind === 'model' && grant.target && store.hasPermission(ADMIN_PROVIDERS_VIEW)) return `/settings/models/${grant.target.id}`;
		return `/settings/teams?team=${grant.team.id}`;
	}

	return (
		<SettingsUsersSection
			classList={props.classList}
			title={t('models_title')}
			description={t('models_description', {usable: props.access.usable, total: props.access.total})}
			to='/settings/teams'
			linkLabel={t('manage_teams')}
			emptyTitle={props.access.grants.length ? undefined : t('models_empty')}
			emptyHint={t('models_empty_hint')}
			testId='user-models'
		>
			<View class='block overflow-hidden rounded-lg border border-border bg-card' web={{element: 'ul'}}>
				<Each of={each(props.access.grants)} key={grant => `${grant.team.id}:${grant.kind}:${grant.target?.id ?? ''}`}>
					{grant => (
						<View class='border-b border-border last:border-b-0 block' web={{element: 'li'}}>
							<NuxtLink
								class='flex items-center gap-4 px-4 py-3 transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none'
								to={linkOf(grant())}
								testID='user-model-grant'
								data-kind={grant().kind}
							>
								<View class='flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10'>
									<Dynamic class='h-4 w-4 text-primary' is={ICONS[grant().kind]} />
								</View>
								<View class='block min-w-0 flex-1'>
									<Text class='block truncate text-sm font-medium text-foreground'>{titleOf(grant())}</Text>
									<Text class='block truncate text-xs text-muted-foreground'>{t('grant_through', {team: grant().team.name})}</Text>
								</View>
								<ChevronRight class='h-4 w-4 shrink-0 text-muted-foreground' />
							</NuxtLink>
						</View>
					)}
				</Each>
			</View>
		</SettingsUsersSection>
	);
}
