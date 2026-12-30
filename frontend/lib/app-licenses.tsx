import {Scroll, signal, Text, View} from 'nsh';
import {BackHandler} from 'nsh/mobile';
import {HtmlButton} from '../ui/html';
import {ArrowLeft} from './icons';
import {barsPadding} from './screen';
import {shellText} from './shell-text';

const LINES = 80;

/** A text in pieces, because a single `Text` of 3,000 lines is slow to lay out. */
function pieces(text: string): string[] {
	const lines = text.split('\n');
	return Array.from({length: Math.ceil(lines.length / LINES)}, (_, index) => lines.slice(index * LINES, (index + 1) * LINES).join('\n'));
}

/** The licences of what the installed app contains: a list, and the text of the chosen entry. */
export function AppLicenses(props: {licenses: [string, string][]; onClose: () => void}) {
	const chosen = signal(-1);
	const back = () => (chosen() < 0 ? props.onClose() : chosen.set(-1));
	BackHandler.on('press', () => {
		back();
		return true;
	});

	return (
		<View class='size-full flex flex-col bg-background text-foreground' style={barsPadding()}>
			<View class='flex flex-row items-center gap-2 border-b border-border p-3'>
				<HtmlButton
					class='flex h-9 w-9 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring'
					type='button'
					accessibilityLabel={shellText('back')}
					testID='licenses-back'
					onClick={back}
				>
					<ArrowLeft class='h-4 w-4' accessibilityElementsHidden />
				</HtmlButton>
				<Text class='text-base font-semibold'>{shellText('licenses')}</Text>
			</View>
			<If
				when={chosen() >= 0}
				else={
					<Scroll class='min-h-0 w-full flex-1' contentClass='p-3'>
						<Each of={props.licenses.map(([covers]) => covers)}>
							{(covers, index) => (
								<HtmlButton
									class='flex w-full flex-row rounded-md px-3 py-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring'
									type='button'
									testID='licenses-entry'
									onClick={() => chosen.set(index())}
								>
									<Text class='line-clamp-2 text-sm'>{covers()}</Text>
								</HtmlButton>
							)}
						</Each>
					</Scroll>
				}
			>
				<Scroll class='min-h-0 w-full flex-1' contentClass='p-4 flex flex-col'>
					<Text class='mb-4 text-sm font-medium'>{props.licenses[chosen()]?.[0]}</Text>
					<Each of={pieces(props.licenses[chosen()]?.[1] ?? '')}>{piece => <Text class='text-xs text-muted-foreground' testID='licenses-text'>{piece()}</Text>}</Each>
				</Scroll>
			</If>
		</View>
	);
}
