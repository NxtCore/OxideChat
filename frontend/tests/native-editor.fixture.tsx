import {mount, Text, View} from 'nsh';
import {usePage} from '../lib/browser';
import {openPage} from '../lib/page';
import {readSvg, applySvgEdits} from '../../legacy/utils/svgEdit';
import {hasOpenLayer, ShadCollapsible, ShadCollapsibleTrigger, ShadDialog, ShadDialogTrigger} from '../ui';

usePage(await openPage());
const markup = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><text fill="#abc">hello</text><rect id="old-box"/></svg>';
const original = readSvg(markup);
const saved = applySvgEdits(markup, {texts: {0: 'A & B <C>'}, colors: {'#aabbcc': '#123456'}, hidden: [1]});
const edited = readSvg(saved);

mount(() => (
	<View>
		<Text testID="svg">{JSON.stringify({original, edited, saved})}</Text>
		<ShadCollapsible defaultOpen>
			<ShadCollapsibleTrigger testID="toggle"><Text>Toggle</Text></ShadCollapsibleTrigger>
		</ShadCollapsible>
		<ShadDialog>
			<ShadDialogTrigger testID="dialog"><Text>Dialog</Text></ShadDialogTrigger>
		</ShadDialog>
		<Text testID="layer">{hasOpenLayer() ? 'open' : 'closed'}</Text>
	</View>
));
