import {mount, Text, View, signal} from 'nsh';
import {usePage} from '../lib/browser';
import {createStores} from '../lib/pinia';
import {useDeveloperStore} from '../stores/developerStore';
import KeyDialog from '../components/developer/CreateKeyDialog';

usePage(await (await import('../lib/page')).openPage());
createStores();
const result = signal('unset');
const developer = useDeveloperStore();
developer.teams = [{id: 'one', name: 'test', is_default: true, models: []}];
developer.createKey = async payload => {
	result.set(payload.expires_at ?? 'never');
	throw new Error('test submission');
};
mount(() => (
	<View>
		<Text testID='result'>{result()}</Text>
		<KeyDialog open={true} />
	</View>
));
