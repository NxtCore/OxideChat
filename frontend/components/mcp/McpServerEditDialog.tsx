import {View, Text} from 'nsh';
import {useEmit} from '../../lib/vue';
import {
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadInput,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadDialogFooter,
	ShadButton,
} from '../../ui';
import {ref, reactive, computed, watch} from '../../lib/vue';
import {Trash2, Loader2} from '../../lib/icons';
import HeaderEditor from '../settings/HeaderEditor';
import McpOAuthFields from './McpOAuthFields';
import ConfigFileNotice from '../settings/ConfigFileNotice';
import {DisabledArea} from '../../ui/html';
import {oauthFormFrom, withOAuth} from '../../utils/mcp';
import {isLocalMcpUrl} from '../../../legacy/utils/localMcp';
import {useMainStore} from '../../stores';
import type {McpServer} from '../../../legacy/types/chat';
import {saveMcpServer, deleteMcpServer} from '../../composables/api/mcp';
import type {ComponentProps} from '../../lib/vue';

export default function McpServerEditDialog(props: {open: boolean; server: McpServer | null; admin?: boolean} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();

	const saving = ref(false);
	const managed = computed(() => !!props.server?.managed_by_config_file);

	const form = reactive({
		name: '',
		transport: 'http',
		url: '',
		headers: '',
		oauth: oauthFormFrom(null),
	});

	const canSave = computed(() => {
		if (form.name.trim() === '') return false;
		return form.url.trim() !== '';
	});

	watch(
		() => props.open,
		isOpen => {
			if (isOpen && props.server) populateForm(props.server);
		}
	);

	watch(
		() => props.server,
		server => {
			if (props.open && server) populateForm(server);
		}
	);

	function populateForm(server: McpServer) {
		form.name = server.name;
		form.transport = 'http';
		form.url = server.connection_config?.url ?? '';
		const rawHeaders = server.connection_config?.headers;
		form.headers = rawHeaders && Object.keys(rawHeaders).length > 0 ? JSON.stringify(rawHeaders, null, 2) : '';
		form.oauth = oauthFormFrom(server.connection_config);
	}

	function buildConnectionConfig(): Record<string, any> {
		let headers: Record<string, string> = {};
		if (form.headers.trim()) {
			try {
				headers = JSON.parse(form.headers);
			} catch {
				headers = {};
			}
		}
		const config = {url: form.url.trim(), headers};
		return isLocalMcpUrl(config.url) ? config : withOAuth(config, form.oauth);
	}

	async function save() {
		if (!props.server || !canSave.value) return;
		saving.value = true;
		try {
			await saveMcpServer(props.admin, props.server.id, {name: form.name.trim(), transport: form.transport, connection_config: buildConnectionConfig()});
			emit('changed');
			emit('update:open', false);
		} catch (e: any) {
			const message = e?.data?.errors?.[0]?.message || store.getTranslation('mcp.update_failed');
			store.toast(message, {type: 'error'});
		} finally {
			saving.value = false;
		}
	}

	async function remove() {
		if (!props.server) return;
		saving.value = true;
		try {
			await deleteMcpServer(props.admin, props.server.id);
			emit('changed');
			emit('update:open', false);
		} catch (e: any) {
			const message = e?.data?.errors?.[0]?.message || store.getTranslation('mcp.delete_failed');
			store.toast(message, {type: 'error'});
		} finally {
			saving.value = false;
		}
	}

	return (
		<ShadDialog
			open={props.open}
			onUpdateOpen={($event: any) => {
				emit('update:open', $event);
			}}
		>
			<ShadDialogContent class='max-h-[90dvh] overflow-y-auto sm:max-w-[480px]'>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation('mcp.edit')}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{props.server?.name}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<View class='block space-y-3 py-2'>
					<If when={managed.value}>
						<ConfigFileNotice hint='mcp_server' testID='mcp-server-config-file' />
					</If>
					<DisabledArea disabled={managed.value}>
						<ShadInput
							class='h-9'
							testID='mcp-server-name'
							modelValue={form.name}
							onUpdateModelValue={($value: any) => {
								form.name = $value;
							}}
							placeholder={store.getTranslation('mcp.name_placeholder')}
						/>
						<ShadSelect
							modelValue={form.transport}
							onUpdateModelValue={($value: any) => {
								form.transport = $value;
							}}
						>
							<ShadSelectTrigger class='h-9'>
								<ShadSelectValue placeholder={store.getTranslation('mcp.transport')} />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<ShadSelectItem value='http'>
									<Text>{store.getTranslation('mcp.transport_http')}</Text>
								</ShadSelectItem>
							</ShadSelectContent>
						</ShadSelect>
						<ShadInput
							class='h-9'
							modelValue={form.url}
							onUpdateModelValue={($value: any) => {
								form.url = $value;
							}}
							placeholder={store.getTranslation('mcp.url_placeholder')}
						/>
						<HeaderEditor
							modelValue={form.headers}
							onUpdateModelValue={($value: any) => {
								form.headers = $value;
							}}
						/>
						<If when={!isLocalMcpUrl(form.url)}>
							<McpOAuthFields
								modelValue={form.oauth}
								onUpdateModelValue={($value: any) => {
									form.oauth = $value;
								}}
							/>
						</If>
					</DisabledArea>
				</View>
				<ShadDialogFooter class='gap-2 pt-2'>
					<If when={!managed.value}>
						<ShadButton class='mr-auto' variant='destructive' size='sm' disabled={saving.value} onClick={remove}>
							<Trash2 class='h-3.5 w-3.5' />
							<Text class='shrink min-w-auto'>{store.getTranslation('common.delete')}</Text>
						</ShadButton>
					</If>
					<ShadButton
						variant='outline'
						size='sm'
						onClick={() => {
							emit('update:open', false);
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation(managed.value ? 'common.close' : 'common.cancel')}</Text>
					</ShadButton>
					<If when={!managed.value}>
						<ShadButton size='sm' disabled={!canSave.value || saving.value} onClick={save}>
							<If when={saving.value}>
								<Loader2 class='h-3.5 w-3.5 animate-spin' />
							</If>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
						</ShadButton>
					</If>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
