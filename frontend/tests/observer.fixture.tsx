import {mount, signal, Text, View} from 'nsh';
import {ResizeObserver} from '../lib/dom';

const reads = signal(0);
const target = {
	async measure() {
		reads.update(n => n + 1);
		return {bounds: {size: {width: 100, height: 100}}, pagePosition: {x: 0, y: 0}};
	},
};
const observer = new ResizeObserver(() => {});
observer.observe(target);
observer.observe(target);
mount(() => (
	<View>
		<Text testID="reads">{String(reads())}</Text>
		<Text testID="stop" onPress={() => observer.disconnect()}>Stop</Text>
	</View>
));
