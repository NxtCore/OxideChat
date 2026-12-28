import {mount, signal, Text, View} from 'nsh';
import {dom} from '../lib/dom';
import {HtmlDiv} from '../ui/html';

let track: any;
const heard = signal<string[]>([]);
const hear = (name: string) => (event: any) => {
	const box = track.getBoundingClientRect();
	heard.set([...heard(), `${name} ${Math.round(event.clientX - box.left)}/${box.width}`]);
};

mount(() => (
	<View class='flex-1 items-center justify-center'>
		<HtmlDiv
			class='h-8 w-64'
			testID='track'
			ref={(el: any) => {
				track = dom(el);
			}}
			onPointerdown={hear('down')}
			onPointermove={hear('move')}
			onPointerup={hear('up')}
		/>
		<Text testID='heard'>{heard().join(', ')}</Text>
	</View>
));
