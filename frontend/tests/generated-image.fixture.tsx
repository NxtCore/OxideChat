import {mount, View} from 'nsh';
import {usePage} from '../lib/browser';
import {openPage} from '../lib/page';
import {HtmlButton, HtmlImg, imageSize} from '../ui/html';

usePage(await openPage());
const images = [
	{name: 'square', width: 1024, height: 1024},
	{name: 'wide', width: 1600, height: 800},
	{name: 'tall', width: 800, height: 1600},
	{name: 'small', width: 100, height: 50},
];
mount(() => (
	<View class='flex flex-col items-start w-[600px]'>
		<Each of={images} key={image => image.name}>
			{image => (
				<HtmlButton testID={`${image().name}-button`} class='shrink w-fit max-w-full overflow-hidden rounded-lg border border-border' type='button'>
					<HtmlImg
						testID={image().name}
						class='max-h-96 max-w-full object-contain'
						src={`data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="${image().width}" height="${image().height}"/>`}
						style={imageSize('', image(), true)}
						alt={image().name}
					/>
				</HtmlButton>
			)}
		</Each>
	</View>
));
