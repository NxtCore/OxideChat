import {Text, View} from 'nsh';
import {shellText} from './shell-text';

export function ReopenApp() {
	return (
		<View class='size-full flex flex-col items-center justify-center bg-background p-6'>
			<Text class='text-center text-base text-foreground' role='alert' testID='shell-reopen'>
				{shellText('reopen')}
			</Text>
		</View>
	);
}
