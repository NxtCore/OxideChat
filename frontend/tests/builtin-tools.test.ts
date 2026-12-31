import {expect, test} from 'nsh/test';
import definitions from '../../src/types/tools/builtin.json';
import {useBuiltinToolTemplates} from '../composables/useBuiltinToolTemplates';

test('the server creates the built-in tools of the configuration file like the settings page', () => {
	const templates = useBuiltinToolTemplates().value.map(({icon, source_kind, source_config, ...tool}: any) => [source_config.builtin_id, {can_test: true, ...tool}]);
	expect(Object.fromEntries(templates)).toEqual(JSON.parse(JSON.stringify(definitions).replaceAll('"$', '"')));
});
