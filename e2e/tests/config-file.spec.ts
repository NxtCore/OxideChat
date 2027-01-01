import {test, expect, saveSettings, type Api} from './support/fixtures';

test.skip(process.env.E2E_WEB !== 'solid', 'The legacy app does not show what the configuration file sets');

async function fileProvider(api: Api) {
	const providers: {id: string; name: string; is_enabled: boolean; managed_by_config_file: boolean}[] = await api.get('/api/v1/admin/providers');
	const provider = providers.find(provider => provider.managed_by_config_file);
	expect(provider?.name).toBe('From the file');
	return provider!;
}

test.describe('configuration file', () => {
	test('a setting of the file is read-only and its neighbours are not', async ({page, api, t}) => {
		expect(await api.get('/api/v1/admin/config/file')).toEqual({settings: ['knowledge_chunking', 'subagents_max_per_turn']});
		const {subagents} = await api.get('/api/v1/base');
		expect(subagents.max_per_turn).toBe(8);

		await page.goto('/settings/admin-config?tab=chat');
		await expect(page.getByTestId('config-subagents-per-turn')).toBeDisabled();
		await expect(page.getByTestId('config-file-badge').filter({visible: true})).toHaveCount(1);
		await expect(page.getByText(t('settings.config_file.setting_hint'))).toBeVisible();

		const concurrent = page.getByTestId('config-subagents-concurrent');
		await concurrent.fill(String(subagents.max_concurrent + 1));
		await saveSettings(page);
		expect((await api.get('/api/v1/base')).subagents).toEqual({...subagents, max_concurrent: subagents.max_concurrent + 1});
		await api.patch('/api/v1/admin/config', {subagents});

		await expect(api.patch('/api/v1/admin/config', {subagents: {...subagents, max_per_turn: 9}})).rejects.toThrow(/409.*managed_by_config_file/s);
	});

	test('the page shows the file in use and what it sets', async ({page, api, t}) => {
		const status = await api.get('/api/v1/admin/config/file/status');
		expect(status.file.state).toBe('current');
		expect(status.file.problems.filter((problem: {severity: string}) => problem.severity === 'error')).toEqual([]);

		await page.goto('/settings/config-file');
		await expect(page.getByTestId('config-file-path')).toContainText('config-file.yaml');
		await expect(page.getByTestId('config-file-state')).toHaveText(t('settings.config_file.state.current'));
		await expect(page.getByTestId('config-file-managed')).toContainText('subagents.max_per_turn');
		await expect(page.getByTestId('config-file-managed')).toContainText('model-from-file');
	});

	test('a file can be checked before the server uses it', async ({page, t}) => {
		await page.goto('/settings/config-file');
		await expect(page.getByTestId('config-file-check')).toBeDisabled();
		await page.getByTestId('config-file-content').fill('version: 1\nsettings:\n  langage: de\n');
		await page.getByTestId('config-file-check').click();
		const problems = page.getByTestId('config-file-check-problems');
		await expect(problems.getByRole('listitem')).toHaveCount(1);
		await expect(problems).toContainText('settings.langage');
		await expect(problems).toContainText(t('settings.config_file.problem_line', {line: '3'}));

		await page.getByTestId('config-file-content').fill('version: 1\nsettings:\n  language: de\n');
		await expect(problems).toBeHidden();
		await page.getByTestId('config-file-check').click();
		await expect(page.getByTestId('config-file-valid')).toBeVisible();

		await page.getByTestId('config-file-input').setInputFiles({name: 'chat.json', mimeType: 'application/json', buffer: Buffer.from('{"version": 1, "teams": []}')});
		await expect(page.getByTestId('config-file-content')).toHaveValue('{"version": 1, "teams": []}');
		await expect(problems).toContainText('teams');
	});

	test('the exported settings are a valid file without secrets', async ({page, api, t}) => {
		await page.goto('/settings/config-file');
		await page.getByTestId('config-file-export').click();
		const yaml = page.getByTestId('config-file-yaml');
		await expect(yaml).toContainText('name: From the file');
		await expect(yaml).toContainText('api_key: { env: FROM_FILE_API_KEY }');
		await expect(page.getByTestId('config-file-variables')).toContainText('FROM_FILE_API_KEY');
		await expect(page.getByTestId('config-file-left-out')).toContainText(t('settings.config_file.left_out.scim_token'));
		await expect(page.getByTestId('config-file-left-out')).toContainText(t('settings.config_file.left_out.unknown_names'));

		const download = page.waitForEvent('download');
		await page.getByTestId('config-file-download').click();
		expect((await download).suggestedFilename()).toBe('oxidechat.yaml');

		await page.getByTestId('config-file-only-new').click();
		await expect(yaml).toBeHidden();
		await page.getByTestId('config-file-export').click();
		await expect(yaml).toBeVisible();
		await expect(yaml).not.toContainText('From the file');
		const {problems} = await api.post('/api/v1/admin/config/file/check', {content: await yaml.textContent()});
		expect(problems.filter((problem: {severity: string}) => problem.severity === 'error')).toEqual([]);
	});

	test('a provider of the file can be tested but not changed', async ({page, api, t}) => {
		const provider = await fileProvider(api);

		await page.goto('/settings/providers');
		const row = page.locator('[data-provider="From the file"]');
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await expect(row.getByTestId(`provider-enabled-${provider.id}`)).toBeDisabled();

		await row.getByRole('link').click();
		await expect(page.getByTestId('provider-config-file')).toContainText(t('settings.config_file.provider_hint'));
		await expect(page.getByTestId('provider-enabled')).toBeDisabled();
		await expect(page.getByTestId('provider-delete')).toHaveCount(0);
		await expect(page.locator('#provider-name')).toBeDisabled();
		await expect(page.locator('#provider-name')).toHaveValue('From the file');
		await expect(page.locator('#api-key')).toBeDisabled();
		await expect(page.getByTestId('provider-kind')).toBeDisabled();
		await expect(page.getByTestId('provider-auth-key')).toBeDisabled();
		await expect(page.getByTestId('provider-test')).toBeEnabled();

		await page.getByTestId('provider-tab-models').click();
		await expect(page.getByTestId('provider-model-add')).toBeDisabled();
		await expect(page.getByTestId('settings-save-bar')).toBeHidden();
	});

	test('the API refuses to change or delete a provider of the file', async ({api}) => {
		const provider = await fileProvider(api);
		await expect(api.put(`/api/v1/admin/providers/${provider.id}`, {is_enabled: true})).rejects.toThrow(/409.*managed_by_config_file/s);
		await expect(api.delete(`/api/v1/admin/providers/${provider.id}`)).rejects.toThrow(/409.*managed_by_config_file/s);
		expect((await fileProvider(api)).is_enabled).toBe(false);
	});

	test('a sign-in provider of the file is read-only', async ({page, api, t}) => {
		const providers: {id: string; slug: string; managed_by_config_file: boolean}[] = await api.get('/api/v1/admin/oauth-providers');
		const provider = providers.find(provider => provider.managed_by_config_file)!;
		expect(provider.slug).toBe('from-file');

		await page.goto('/settings/admin-config?tab=sign_in');
		await page.getByTestId('oauth-configure-from-file').click();
		await expect(page.getByTestId('oauth-config-file')).toContainText(t('settings.config_file.sign_in_hint'));
		await expect(page.getByTestId('oauth-name')).toHaveValue('Login from the file');
		await expect(page.getByTestId('oauth-name')).toBeDisabled();
		await expect(page.getByTestId('oauth-enabled')).toBeDisabled();
		await expect(page.getByTestId('oauth-save')).toHaveCount(0);
		await expect(page.getByTestId('oauth-remove')).toHaveCount(0);
		await page
			.getByRole('button', {name: t('common.close')})
			.first()
			.click();
		await expect(page.getByTestId('oauth-name')).toHaveCount(0);

		await expect(api.delete(`/api/v1/admin/oauth-providers/${provider.id}`)).rejects.toThrow(/409.*managed_by_config_file/s);
	});

	test('a role of the file can be read but not edited', async ({page, api, t}) => {
		await page.goto('/settings/roles');
		const row = page.locator('[data-testid="role-row"][data-role-name="Role from the file"]');
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await expect(row.getByTestId('role-delete')).toHaveCount(0);
		await row.getByTestId('role-edit').click();
		await expect(page.getByText(t('settings.config_file.role_hint'))).toBeVisible();
		await expect(page.getByTestId('role-name')).toBeDisabled();
		await expect(page.getByTestId('role-permission-admin.analytics.view')).toBeChecked();
		await expect(page.getByTestId('role-permission-admin.analytics.view')).toBeDisabled();
		await expect(page.getByTestId('role-save')).toHaveCount(0);

		const roles: {id: string; name: string; managed_by_config_file: boolean}[] = await api.get('/api/v1/admin/roles');
		const role = roles.find(role => role.managed_by_config_file)!;
		await expect(api.put(`/api/v1/admin/roles/${role.id}`, {name: role.name, permissions: []})).rejects.toThrow(/409.*managed_by_config_file/s);
	});

	test('only the members of a team of the file can change', async ({page, api, t}) => {
		const teams: {items: {id: string; name: string; managed_by_config_file: boolean}[]} = await api.get('/api/v1/admin/teams?size=100&search=from%20the%20file');
		const team = teams.items.find(team => team.managed_by_config_file)!;
		expect(team.name).toBe('Team from the file');

		await page.goto(`/settings/teams?team=${team.id}`);
		await expect(page.getByTestId('team-config-file')).toContainText(t('settings.config_file.team_hint'));
		await expect(page.getByTestId('team-name')).toHaveValue('Team from the file');
		await expect(page.getByTestId('team-name')).toBeDisabled();
		await page.getByTestId('team-tab-routing').click();
		await expect(page.getByTestId('team-provider-selector')).toBeDisabled();

		await page.getByRole('tab', {name: t('settings.teams.members')}).click();
		const {username} = await api.get('/api/v1/users/@me');
		await page.getByTestId(`team-member-${username}`).click();
		await saveSettings(page);
		const members = async () => (await api.get(`/api/v1/admin/teams/${team.id}`)).members.map((member: {username: string}) => member.username);
		expect(await members()).toEqual([username]);
		await api.put(`/api/v1/admin/teams/${team.id}/members`, {user_ids: []});
		await expect(api.put(`/api/v1/admin/teams/${team.id}/models`, {provider_ids: [], model_ids: []})).rejects.toThrow(/409.*managed_by_config_file/s);
	});

	test('only the users of a budget of the file can change', async ({page, api, t}) => {
		const budgets: {items: {id: string; name: string; managed_by_config_file: boolean}[]} = await api.get('/api/v1/admin/budgets?size=100');
		const budget = budgets.items.find(budget => budget.managed_by_config_file)!;
		expect(budget.name).toBe('Budget from the file');
		const path = `/api/v1/admin/budgets/${budget.id}`;
		const targets = async () => (await api.get(`${path}/assignments`)).targets.map(({kind, label}: {kind: string; label: string}) => ({kind, label}));
		expect(await targets()).toEqual([{kind: 'team', label: 'Team from the file'}]);

		await page.goto(`/settings/budgets?budget=${budget.id}`);
		await page.getByRole('tab', {name: t('settings.budgets.tab_budgets')}).click();
		await expect(page.getByTestId(`budget-item-${budget.id}`).getByTestId('config-file-badge')).toBeVisible();
		await expect(page.getByTestId('budget-config-file')).toContainText(t('settings.config_file.budget_hint'));
		await expect(page.getByTestId('budget-name')).toHaveValue('Budget from the file');
		await expect(page.getByTestId('budget-name')).toBeDisabled();
		await expect(page.getByTestId('budget-delete')).toHaveCount(0);
		await expect(page.getByTestId('budget-assignments-row')).toHaveCount(1);
		await expect(page.getByTestId('budget-assignments-remove')).toHaveCount(0);

		const {id, username} = await api.get('/api/v1/users/@me');
		await page.getByTestId('budget-assignments-add').click();
		await page.getByTestId('budget-assignments-search').fill('from the file');
		await expect(page.getByTestId(/^budget-assignments-option-team:/)).toBeDisabled();
		await page.getByTestId('budget-assignments-search').fill(username);
		await page.getByTestId(`budget-assignments-option-user:${id}`).click();
		await page.keyboard.press('Escape');
		await saveSettings(page);
		expect(await targets()).toContainEqual({kind: 'user', label: username});
		await page.getByTestId('budget-assignments-remove').click();
		await saveSettings(page);
		expect(await targets()).toHaveLength(1);

		await expect(api.patch(path, {amount: '1'})).rejects.toThrow(/409.*managed_by_config_file/s);
		await expect(api.put(`${path}/assignments`, {targets: []})).rejects.toThrow(/409.*managed_by_config_file/s);
	});

	test('a model keeps what the file sets and the rest can change', async ({page, api, t}) => {
		const provider = await fileProvider(api);
		await api.post(`/api/v1/admin/providers/${provider.id}/sync`);
		const [model]: {id: string}[] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
		const path = `/api/v1/admin/models/${model.id}`;
		expect(await api.get(path)).toMatchObject({display_name: 'Model from the file', managed_by_config_file: ['name', 'price']});
		expect((await api.get(`${path}/pricing`)).override_pricing).toEqual({input: 1.5, output: 3});

		await page.goto(`/settings/models/${model.id}`);
		const fields = [t('settings.models.editor.display_name'), t('settings.models.editor.pricing')].join(', ');
		await expect(page.getByTestId('model-config-file')).toContainText(t('settings.config_file.model_hint', {fields}));
		await expect(page.locator('#display-name')).toHaveValue('Model from the file');
		await expect(page.locator('#display-name')).toBeDisabled();
		await expect(page.getByTestId('model-enabled')).toBeEnabled();
		await page.getByRole('tab', {name: t('settings.models.editor.providers')}).click();
		await expect(page.getByTestId('pricing-input')).toHaveValue('1.5');
		await expect(page.getByTestId('pricing-input')).toBeDisabled();
		await expect(page.getByTestId('pricing-remove-override')).toBeDisabled();

		await page.getByRole('tab', {name: t('settings.models.editor.core_prompt')}).click();
		await page.getByTestId('system-prompt').fill('Answer briefly.');
		await saveSettings(page);
		expect(await api.get(path)).toMatchObject({display_name: 'Model from the file', system_prompt: 'Answer briefly.'});
		await api.patch(path, {system_prompt: null});

		await expect(api.patch(path, {display_name: 'Mine'})).rejects.toThrow(/409.*managed_by_config_file/s);
		await expect(api.delete(`${path}/pricing`)).rejects.toThrow(/409.*managed_by_config_file/s);
	});

	test('a gateway model and the aliases of the file are read-only', async ({page, api, t}) => {
		const provider = await fileProvider(api);
		await api.post(`/api/v1/admin/providers/${provider.id}/sync`);
		const models: {id: string; name: string; targets: unknown[]; managed_by_config_file: boolean}[] = await api.get('/api/v1/admin/gateway-models');
		const model = models.find(model => model.managed_by_config_file)!;
		expect(model).toMatchObject({name: 'model-from-file', aliases: ['alias-from-file'], retries: 1, targets: [{display_name: 'Model from the file'}]});

		await page.goto('/developer/gateway-models');
		const row = page.locator('[data-testid="gateway-model-row"][data-name="model-from-file"]');
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await expect(row.getByTestId('gateway-model-enabled')).toBeDisabled();
		await row.getByTestId('gateway-model-menu').click();
		await expect(page.getByTestId('gateway-model-duplicate')).toBeVisible();
		await expect(page.getByTestId('gateway-model-delete')).toHaveCount(0);
		await page.keyboard.press('Escape');

		await page.getByTestId('gateway-models-tab-aliases').click();
		for (const alias of ['alias-from-file', 'direct-from-file']) {
			const row = page.locator(`[data-testid="gateway-alias-row"][data-alias="${alias}"]`);
			await expect(row.getByTestId('config-file-badge')).toBeVisible();
			await expect(row.getByTestId('gateway-alias-target')).toHaveCount(0);
			await expect(row.getByTestId('gateway-alias-remove')).toHaveCount(0);
		}

		await page.goto(`/developer/gateway-models/${model.id}`);
		await expect(page.getByTestId('gateway-model-config-file')).toContainText(t('settings.config_file.gateway_model_hint'));
		await expect(page.getByTestId('gateway-model-name')).toHaveValue('model-from-file');
		await expect(page.getByTestId('gateway-model-name')).toBeDisabled();
		await expect(page.getByTestId('gateway-model-alias-input')).toBeDisabled();
		await expect(page.getByTestId('gateway-model-retries')).toBeDisabled();
		await expect(page.getByTestId('gateway-model-enabled-switch')).toBeDisabled();
		await expect(page.getByTestId('gateway-model-target-remove')).toBeDisabled();
		await expect(page.getByTestId('gateway-model-target-add')).toHaveCount(0);
		await expect(page.getByTestId('gateway-model-editor-delete')).toHaveCount(0);

		await expect(api.delete(`/api/v1/admin/gateway-models/${model.id}`)).rejects.toThrow(/409.*managed_by_config_file/s);
		await expect(api.put('/api/v1/admin/gateway-models/aliases', {alias: 'direct-from-file'})).rejects.toThrow(/409.*managed_by_config_file/s);
	});

	test('the API limits of a team of the file can be read but not changed', async ({page, api, t}) => {
		await page.goto('/developer/gateway-admin');
		await page.getByRole('tab', {name: t('developer.admin.tabs.teams')}).click();
		const row = page.locator('[data-testid="gateway-team-row"][data-name="Team from the file"]');
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await expect(row.getByRole('switch')).toBeDisabled();
		await expect(row.getByRole('switch')).not.toBeChecked();
		await row.getByRole('button', {name: t('gateway_models.view')}).click();
		await expect(page.getByTestId('team-limits-config-file')).toContainText(t('settings.config_file.gateway_team_hint'));
		await expect(page.getByTestId('team-limits-concurrency')).toHaveValue('7');
		await expect(page.getByTestId('team-limits-concurrency')).toBeDisabled();
		await expect(page.getByRole('dialog').getByRole('button', {name: t('common.save')})).toHaveCount(0);

		const teams: {items: {id: string; name: string}[]} = await api.get('/api/v1/admin/gateway/teams?search=from%20the%20file');
		const team = teams.items.find(team => team.name === 'Team from the file')!;
		await expect(api.put(`/api/v1/admin/gateway/teams/${team.id}/access`, {enabled: true})).rejects.toThrow(/409.*managed_by_config_file/s);
	});

	test('a tool of the file can be read but not changed', async ({page, api, t}) => {
		const tools: {id: string; name: string; managed_by_config_file: boolean}[] = await api.get('/api/v1/admin/tools');
		const tool = tools.find(tool => tool.managed_by_config_file)!;
		expect(tool).toMatchObject({name: 'tool-from-file', source_kind: 'HTTP', is_enabled: false, functions: [{name: 'now'}, {name: 'forecast'}]});

		await page.goto('/settings/tools');
		const row = page.locator('[data-testid="tool-row"][data-name="tool-from-file"]');
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await expect(row.getByRole('switch')).toBeDisabled();
		await expect(row.getByTestId(`tool-settings-${tool.id}`)).toHaveCount(0);
		await row.getByTestId('tool-edit').click();
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByTestId('tool-config-file')).toContainText(t('settings.config_file.tool_hint'));
		await expect(dialog.getByLabel(t('settings.tools.display_name'))).toHaveValue('Tool from the file');
		await expect(dialog.getByLabel(t('settings.tools.display_name'))).toBeDisabled();
		await dialog.getByRole('tab', {name: t('settings.tools.source')}).click();
		await expect(dialog.getByLabel(t('settings.tools.system_prompt'))).toHaveValue('Ask for the city first.');
		await expect(dialog.getByLabel(t('settings.tools.system_prompt'))).toBeDisabled();
		await dialog.getByRole('tab', {name: t('settings.tools.functions')}).click();
		await dialog.getByRole('button', {name: 'forecast'}).click();
		await expect(dialog.getByPlaceholder(t('settings.tools.function_name_placeholder'))).toHaveValue('forecast');
		await expect(dialog.getByPlaceholder(t('settings.tools.function_name_placeholder'))).toBeDisabled();
		await expect(dialog.getByRole('button', {name: t('common.save')})).toHaveCount(0);
		await expect(dialog.getByRole('button', {name: t('common.delete')})).toHaveCount(0);

		await expect(api.put(`/api/v1/admin/tools/${tool.id}`, {is_enabled: true})).rejects.toThrow(/409.*managed_by_config_file/s);
		await expect(api.put(`/api/v1/admin/tools/${tool.id}/settings`, {settings: {}})).rejects.toThrow(/409.*managed_by_config_file/s);
		await expect(api.delete(`/api/v1/admin/tools/${tool.id}`)).rejects.toThrow(/409.*managed_by_config_file/s);
	});

	test('the settings of a built-in tool of the file can be read but not changed', async ({page, api, t}) => {
		const tool = await api.post('/api/v1/admin/tools', {
			name: 'websearch',
			display_name: 'Search from the file',
			source_kind: 'BUILTIN',
			source_config: {builtin_id: 'websearch'},
			settings_schema: {type: 'object', properties: {api_key: {type: 'string', secret: true}}},
			functions: [],
		});
		try {
			await api.put(`/api/v1/admin/tools/${tool.id}/settings`, {settings: {provider: 'exa', api_key: 'key', region: 'eu'}});
			await page.route('**/api/v1/admin/tools', async route => {
				const response = await route.fetch();
				const tools: {id: string}[] = await response.json();
				await route.fulfill({response, json: tools.map(item => ({...item, managed_by_config_file: item.id === tool.id}))});
			});
			await page.goto('/settings/tools');
			await page.getByTestId(`tool-settings-${tool.id}`).click();
			const dialog = page.getByRole('dialog');
			await expect(dialog.getByTestId('tool-settings-config-file')).toContainText(t('settings.config_file.tool_hint'));
			await expect(dialog.getByTestId('setting-provider')).toContainText('exa');
			await expect(dialog.getByTestId('setting-provider')).toBeDisabled();
			await expect(dialog.getByTestId('setting-api_key')).toBeDisabled();
			await expect(dialog.getByRole('button', {name: t('common.save')})).toHaveCount(0);
		} finally {
			await api.delete(`/api/v1/admin/tools/${tool.id}`);
		}
	});

	test('an MCP server of the file can be read but not changed', async ({page, api, t}) => {
		const servers: {id: string; name: string; managed_by_config_file: boolean}[] = await api.get('/api/v1/admin/mcp-servers');
		const server = servers.find(server => server.managed_by_config_file)!;
		expect(server).toMatchObject({
			name: 'Server from the file',
			is_enabled: false,
			connection_config: {url: 'https://mcp.example.com/mcp', headers: {'X-Key': '***'}, oauth: {client_id: 'chat'}},
		});

		await page.goto('/settings/tools');
		await page
			.getByRole('button', {name: t('sidebar.manage_mcp')})
			.first()
			.click();
		const row = page.locator('[data-testid="mcp-server-row"][data-name="Server from the file"]');
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await expect(row.getByRole('switch')).toBeDisabled();
		await expect(row.getByRole('button', {name: t('mcp.delete')})).toHaveCount(0);
		await row.getByRole('button', {name: t('mcp.edit')}).click();
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByTestId('mcp-manager-config-file')).toContainText(t('settings.config_file.mcp_server_hint'));
		await expect(dialog.getByPlaceholder(t('mcp.url_placeholder'))).toHaveValue('https://mcp.example.com/mcp');
		await expect(dialog.getByPlaceholder(t('mcp.url_placeholder'))).toBeDisabled();
		await expect(dialog.getByTestId('mcp-oauth-enabled')).toBeDisabled();
		await expect(dialog.getByRole('button', {name: t('mcp.save')})).toHaveCount(0);
		await dialog.getByRole('button', {name: t('settings.back')}).click();
		await expect(row).toBeVisible();

		await expect(api.put(`/api/v1/admin/mcp-servers/${server.id}`, {is_enabled: true})).rejects.toThrow(/409.*managed_by_config_file/s);
		await expect(api.delete(`/api/v1/admin/mcp-servers/${server.id}`)).rejects.toThrow(/409.*managed_by_config_file/s);
	});

	test('a preset of the file can be read but not changed', async ({page, api, t}) => {
		const presets: {id: string; slug: string}[] = await api.get('/api/v1/presets?mode=standard');
		const preset = await api.get(
			`/api/v1/presets/${(await api.get('/api/v1/admin/presets?mode=standard')).find((item: {slug: string}) => item.slug === 'from-file').id}`
		);
		expect(presets.some(item => item.id === preset.id)).toBe(false);
		expect(preset).toMatchObject({
			scope: 'team',
			team: {name: 'Team from the file'},
			default_level: 'low',
			levels: [{key: 'low'}, {key: 'high', label: 'Thorough', reasoning: {effort: 'high'}}],
			is_enabled: false,
			can_edit: false,
			can_manage: false,
			managed_by_config_file: true,
		});
		expect(preset.tool_ids).toHaveLength(1);

		await page.goto('/settings/presets?tab=all');
		const row = page.locator('[data-testid="admin-preset-row"][data-preset-key="presets/from-file"]');
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await expect(row.getByTestId('admin-preset-enabled')).toBeDisabled();
		await row.getByTestId('admin-preset-menu').click();
		await expect(page.getByTestId('admin-preset-rename')).toHaveCount(0);
		await page.getByRole('menuitem', {name: t('presets.settings.view')}).click();

		await expect(page.getByTestId('preset-config-file')).toContainText(t('settings.config_file.preset_hint'));
		await expect(page.getByTestId('preset-name')).toHaveValue('Preset from the file');
		await expect(page.getByTestId('preset-name')).toBeDisabled();
		await expect(page.getByTestId('preset-slug')).toBeDisabled();
		await expect(page.getByTestId('preset-editor-delete')).toHaveCount(0);
		await page.getByTestId('preset-tab-instructions').click();
		await expect(page.locator('textarea').filter({visible: true})).toHaveValue('Answer in one sentence.');
		await expect(page.locator('textarea').filter({visible: true})).toBeDisabled();
		await page.getByTestId('preset-tab-starters').click();
		await expect(page.locator('input').filter({visible: true}).first()).toBeDisabled();
		await page.getByTestId('preset-tab-sharing').click();
		await expect(page.getByTestId('preset-sharing')).toContainText('Team from the file');
		await expect(page.getByTestId('preset-sharing')).toContainText(t('presets.editor.share_effect.team'));
		await expect(page.getByTestId('settings-save-bar')).toBeHidden();

		const refused = /409.*managed_by_config_file/s;
		await expect(api.patch(`/api/v1/admin/presets/${preset.id}`, {is_enabled: true})).rejects.toThrow(refused);
		await expect(api.delete(`/api/v1/presets/${preset.id}`)).rejects.toThrow(refused);
		await expect(api.put(`/api/v1/presets/${preset.id}/assignments`, {targets: []})).rejects.toThrow(refused);
	});

	test('an arena of the file can be read but not changed', async ({page, t}) => {
		await page.goto('/settings/arenas');
		const row = page.locator('[data-testid="arena-row"][data-preset-key="presets/duel-from-file"]');
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await expect(row.getByRole('switch')).toHaveCount(0);
		await row.getByRole('link').click();
		await expect(page.getByTestId('preset-config-file')).toContainText(t('settings.config_file.arena_hint'));
		await expect(page.getByTestId('preset-name')).toBeDisabled();
		await page.getByTestId('preset-tab-models').click();
		await expect(page.getByTestId('arena-model-row')).toHaveCount(2);
		await expect(page.getByTestId('arena-model-remove').first()).toBeDisabled();
		await page.getByTestId('preset-tab-options').click();
		await expect(page.getByTestId('arena-option-show_reasoning')).toBeChecked();
		await expect(page.getByTestId('arena-option-show_reasoning')).toBeDisabled();
		await page.getByTestId('preset-tab-results').click();
		await expect(page.getByTestId('settings-save-bar')).toBeHidden();
	});

	test('a guardrail of the file can be read and tested but not changed', async ({page, api, seed, t}) => {
		const rules: {id: string; name: string; managed_by_config_file: boolean}[] = await api.get('/api/v1/admin/guard/rules');
		const listed = rules.find(rule => rule.name === 'Rule from the file')!;
		expect(listed).toMatchObject({managed_by_config_file: true, enabled: false, mode: 'enforce', targets: [{kind: 'team', label: 'Team from the file'}]});

		await page.goto('/settings/guardrails');
		const card = page.locator('[data-testid="guard-rule-card"][data-rule-name="Rule from the file"]');
		await expect(card.getByTestId('config-file-badge')).toBeVisible();
		await expect(card.getByTestId('guard-rule-enabled')).toBeDisabled();
		await card.getByRole('link').first().click();

		await expect(page.getByTestId('guard-config-file')).toContainText(t('settings.config_file.guardrail_hint'));
		await expect(page.getByTestId('guard-rule-name')).toHaveValue('Rule from the file');
		await expect(page.getByTestId('guard-rule-name')).toBeDisabled();
		await expect(page.getByTestId('guard-editor-delete')).toHaveCount(0);
		await page.getByTestId('flow-edit-source').click();
		await expect(page.getByTestId('guard-source-web_chat')).toBeDisabled();
		await expect(page.getByTestId('guard-priority')).toBeDisabled();
		await expect(page.getByTestId('guard-rule-enabled-switch')).toBeDisabled();
		await expect(page.getByTestId('guard-panel-source')).toContainText('Team from the file');
		await page.getByTestId('flow-edit-match').click();
		await expect(page.getByTestId('guard-action-block')).toBeDisabled();
		await expect(page.getByTestId('guard-block-message')).toHaveValue('No weather here.');
		await expect(page.getByTestId('guard-block-message')).toBeDisabled();
		await page.getByTestId('guard-test-toggle').click();
		await expect(page.getByTestId('guard-test-prompt')).toBeEnabled();
		await expect(page.getByTestId('settings-save-bar')).toBeHidden();

		const refused = /409.*managed_by_config_file/s;
		const path = `/api/v1/admin/guard/rules/${listed.id}`;
		const {name, description, enabled, mode, priority, flow, applies_to} = await api.get(path);
		flow.nodes[0].model_id = seed.model.id;
		await expect(api.put(path, {name, description, enabled: !enabled, mode, priority, flow, applies_to})).rejects.toThrow(refused);
		await expect(api.put(`${path}/assignments`, {targets: [{kind: 'everyone'}]})).rejects.toThrow(refused);
		await expect(api.delete(path)).rejects.toThrow(refused);
	});

	test('a notice of the file can be read but not changed', async ({page, api, t}) => {
		await page.goto('/settings/notices');
		const row = page.getByTestId('admin-notice').filter({hasText: 'Notice from the file'});
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await expect(row).toContainText(t('notices.admin.expired'));
		await expect(row.getByTestId('notice-edit')).toHaveCount(0);
		await expect(row.getByTestId('notice-delete')).toHaveCount(0);
		await row.getByTestId('notice-view').click();

		const dialog = page.getByRole('dialog', {name: t('notices.admin.view_notice')});
		await expect(dialog.getByTestId('notice-config-file')).toContainText(t('settings.config_file.notice_hint'));
		await expect(dialog.locator('#notice-title')).toHaveValue('Notice from the file');
		for (const field of ['title', 'level', 'dismissible', 'body', 'link', 'start', 'end']) await expect(dialog.locator(`#notice-${field}`)).toBeDisabled();
		await expect(dialog.getByTestId('notice-targets')).toContainText('Team from the file');
		await expect(dialog.getByTestId('notice-save')).toHaveCount(0);
		await dialog
			.getByRole('button', {name: t('common.close')})
			.first()
			.click();
		await expect(dialog).toHaveCount(0);

		const {items} = await api.get('/api/v1/admin/notices?source=manual&state=expired&size=100');
		const {notice} = items.find((item: {notice: {title: string}}) => item.notice.title === 'Notice from the file');
		const refused = /409.*managed_by_config_file/s;
		const path = `/api/v1/admin/notices/${notice.id}`;
		const targets = [{kind: 'everyone'}];
		await expect(api.put(path, {title: 'Changed', level: 'info', dismissible: true, assignments: {targets}})).rejects.toThrow(refused);
		await expect(api.put(`${path}/assignments`, {targets})).rejects.toThrow(refused);
		await expect(api.delete(path)).rejects.toThrow(refused);
	});

	test('knowledge settings and connections of the file are read-only', async ({page, api, t}) => {
		await page.goto('/settings/tools/knowledge');
		for (const field of ['size', 'overlap']) await expect(page.getByTestId(`knowledge-chunk-${field}`)).toBeDisabled();
		await expect(page.getByTestId('knowledge-chunk-size')).toHaveValue('420');
		await expect(page.getByTestId('knowledge-default-connection')).toBeEnabled();
		const row = page.getByTestId('knowledge-connection-Store from the file');
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await expect(row).toContainText(t('settings.config_file.setting_hint'));
		await expect(page.getByTestId('knowledge-connection-test-Store from the file')).toBeEnabled();
		await expect(page.getByTestId('knowledge-connection-configure-Store from the file')).toHaveCount(0);

		const {connections, reranker, defaults} = await api.get('/api/v1/admin/rag');
		const connection = connections.find((item: {managed_by_config_file: boolean}) => item.managed_by_config_file);
		const refused = /409.*managed_by_config_file/s;
		const path = `/api/v1/admin/rag/connections/${connection.id}`;
		await expect(api.put('/api/v1/admin/rag', {reranker, defaults, chunking: {chunk_size: 300, overlap_percent: 15}})).rejects.toThrow(refused);
		await expect(api.put(path, {name: 'Changed', kind: 'qdrant', mode: 'read_only', url: 'http://127.0.0.1:9', secret: null, embedding: null})).rejects.toThrow(
			refused
		);
		await expect(api.delete(path)).rejects.toThrow(refused);
	});

	test('a knowledge base of the file is read-only', async ({page, api, t}) => {
		const provider = await fileProvider(api);
		await api.post(`/api/v1/admin/providers/${provider.id}/sync`);
		await page.goto('/settings/knowledge');
		const row = page.getByTestId('knowledge-row-Handbook from the file');
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await row.click();

		const notice = page.getByTestId('knowledge-config-file');
		await expect(notice).toContainText(t('settings.config_file.knowledge_base_hint'));
		await expect(page.getByTestId('knowledge-name')).toHaveValue('Handbook from the file');
		await expect(page.getByTestId('knowledge-name')).not.toBeEditable();
		await expect(page.getByTestId('knowledge-delete')).toHaveCount(0);
		await page.getByTestId('knowledge-tab-source').click();
		await expect(page.getByTestId('knowledge-source-readonly')).toContainText('handbook');
		await page.getByTestId('knowledge-tab-sharing').click();
		await expect(notice).toContainText(t('settings.config_file.knowledge_sharing_hint'));
		await expect(page.getByTestId('knowledge-sharing')).toContainText('Team from the file');
		await page.getByTestId('knowledge-tab-models').click();
		await expect(notice).toContainText(t('settings.config_file.knowledge_models_hint'));
		const model = page.getByTestId('knowledge-models-model-Model from the file').getByRole('checkbox');
		await expect(model).toBeChecked();
		await expect(model).toBeDisabled();
		await expect(page.getByTestId('knowledge-models-admins-only')).toHaveCount(0);
		await page.getByTestId('knowledge-tab-access').click();
		await expect(notice).toHaveCount(0);

		const bases: {id: string; name: string; view: unknown}[] = await api.get('/api/v1/knowledge-bases');
		const base = bases.find(item => item.name === 'Handbook from the file')!;
		const refused = /409.*managed_by_config_file/s;
		const path = `/api/v1/knowledge-bases/${base.id}`;
		await expect(api.put(`${path}/assignments`, {targets: [{kind: 'everyone'}]})).rejects.toThrow(refused);
		await expect(api.put(`${path}/model-access`, {providers: [], upstream_providers: [], models: []})).rejects.toThrow(refused);
		await expect(api.delete(path)).rejects.toThrow(refused);
	});

	test('what the file leaves out of a knowledge base can be changed', async ({page, api, t}) => {
		const bases: {id: string; name: string; managed_by_config_file: string[]}[] = await api.get('/api/v1/knowledge-bases');
		const base = bases.find(item => item.name === 'Notes from the file')!;
		expect(base.managed_by_config_file).toEqual(['settings']);
		await page.goto(`/settings/knowledge/${base.id}?tab=models`);
		await expect(page.getByTestId('knowledge-models-unrestricted')).toBeVisible();
		await expect(page.getByTestId('knowledge-config-file')).toHaveCount(0);
		await page.getByTestId('knowledge-models-provider-From the file').click();
		await page.getByTestId('knowledge-tab-sharing').click();
		await expect(page.getByTestId('knowledge-sharing')).toContainText(t('knowledge.sharing.empty'));
		await saveSettings(page);

		const path = `/api/v1/knowledge-bases/${base.id}/model-access`;
		const {targets, providers} = await api.get(path);
		expect(targets.providers).toEqual([providers.find((provider: {name: string}) => provider.name === 'From the file').id]);
		await api.put(path, {providers: [], upstream_providers: [], models: []});
	});

	test('the SCIM token of the file works and cannot be revoked', async ({page, api, baseURL}) => {
		const users = (token: string) => fetch(`${baseURL}/api/v1/scim/v2/Users`, {headers: {Authorization: `Bearer ${token}`}});
		expect((await users('scim-token-from-the-environment-0123')).status).toBe(200);
		expect((await users('scim-token-from-the-environment-0124')).status).toBe(401);

		await page.goto('/settings/scim');
		const row = page.getByTestId('scim-token-row').filter({hasText: 'Login from the file'});
		await expect(row).toContainText('from-file …0123');
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await expect(row.getByTestId('scim-token-revoke')).toHaveCount(0);

		const {tokens} = await api.get('/api/v1/admin/scim/tokens');
		const token = tokens.find((item: {managed_by_config_file: boolean}) => item.managed_by_config_file);
		await expect(api.delete(`/api/v1/admin/scim/tokens/${token.id}`)).rejects.toThrow(/409.*managed_by_config_file/s);
		expect((await users('scim-token-from-the-environment-0123')).status).toBe(200);
	});

	test('a text of the file is used and cannot be edited', async ({page, api, baseURL, t}) => {
		const key = 'scim.error.nested_group';
		await page.goto('/settings/translations');
		await page.getByTestId('translations-search').fill(key);
		const row = page.getByTestId(`translation-${key}`);
		await expect(row).toContainText('Groups of the file have no groups.');
		await expect(row).toContainText(t('settings.translations.edited'));
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await expect(row).toBeDisabled();
		expect((await (await fetch(`${baseURL}/api/v1/i18n/en`)).json()).scim.error.nested_group).toBe('Groups of the file have no groups.');

		const change = {language: 'en', key_path: key, value: 'Changed', is_override: true};
		await expect(api.put('/api/v1/admin/i18n/translations', change)).rejects.toThrow(/409.*managed_by_config_file/s);
	});
});
