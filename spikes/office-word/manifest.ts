import {createHash} from 'node:crypto';

function stableId(origin: string): string {
	const hash = createHash('sha256').update(`office-word-spike:${origin}`).digest();
	hash[6] = (hash[6]! & 0x0f) | 0x50;
	hash[8] = (hash[8]! & 0x3f) | 0x80;
	const hex = hash.toString('hex');
	return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-');
}

function escape(text: string): string {
	return text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
}

export function manifest(origin: string, displayName: string): string {
	const name = escape(displayName);
	const icon = (size: number) => `${origin}/office/icon-${size}.png`;
	return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<OfficeApp xmlns="http://schemas.microsoft.com/office/appforoffice/1.1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bt="http://schemas.microsoft.com/office/officeappbasictypes/1.0" xmlns:ov="http://schemas.microsoft.com/office/taskpaneappversionoverrides" xsi:type="TaskPaneApp">
	<Id>${stableId(origin)}</Id>
	<Version>1.0.0.0</Version>
	<ProviderName>${name}</ProviderName>
	<DefaultLocale>en-US</DefaultLocale>
	<DisplayName DefaultValue="${name}"/>
	<Description DefaultValue="Throwaway test of a task pane in Word."/>
	<IconUrl DefaultValue="${icon(32)}"/>
	<HighResolutionIconUrl DefaultValue="${icon(64)}"/>
	<SupportUrl DefaultValue="${origin}/"/>
	<AppDomains>
		<AppDomain>${origin}</AppDomain>
	</AppDomains>
	<Hosts>
		<Host Name="Document"/>
	</Hosts>
	<Requirements>
		<Sets DefaultMinVersion="1.3">
			<Set Name="WordApi" MinVersion="1.3"/>
		</Sets>
	</Requirements>
	<DefaultSettings>
		<SourceLocation DefaultValue="${origin}/office/word.html"/>
	</DefaultSettings>
	<Permissions>ReadWriteDocument</Permissions>
	<VersionOverrides xmlns="http://schemas.microsoft.com/office/taskpaneappversionoverrides" xsi:type="VersionOverridesV1_0">
		<Hosts>
			<Host xsi:type="Document">
				<DesktopFormFactor>
					<GetStarted>
						<Title resid="Name"/>
						<Description resid="Hint"/>
						<LearnMoreUrl resid="Pane"/>
					</GetStarted>
					<ExtensionPoint xsi:type="PrimaryCommandSurface">
						<OfficeTab id="TabHome">
							<Group id="Spike.Group">
								<Label resid="Name"/>
								<Icon>
									<bt:Image size="16" resid="Icon16"/>
									<bt:Image size="32" resid="Icon32"/>
									<bt:Image size="80" resid="Icon80"/>
								</Icon>
								<Control xsi:type="Button" id="Spike.Open">
									<Label resid="Name"/>
									<Supertip>
										<Title resid="Name"/>
										<Description resid="Hint"/>
									</Supertip>
									<Icon>
										<bt:Image size="16" resid="Icon16"/>
										<bt:Image size="32" resid="Icon32"/>
										<bt:Image size="80" resid="Icon80"/>
									</Icon>
									<Action xsi:type="ShowTaskpane">
										<TaskpaneId>SpikePane</TaskpaneId>
										<SourceLocation resid="Pane"/>
									</Action>
								</Control>
							</Group>
						</OfficeTab>
					</ExtensionPoint>
				</DesktopFormFactor>
			</Host>
		</Hosts>
		<Resources>
			<bt:Images>
				<bt:Image id="Icon16" DefaultValue="${icon(16)}"/>
				<bt:Image id="Icon32" DefaultValue="${icon(32)}"/>
				<bt:Image id="Icon80" DefaultValue="${icon(80)}"/>
			</bt:Images>
			<bt:Urls>
				<bt:Url id="Pane" DefaultValue="${origin}/office/word.html"/>
			</bt:Urls>
			<bt:ShortStrings>
				<bt:String id="Name" DefaultValue="${name}"/>
			</bt:ShortStrings>
			<bt:LongStrings>
				<bt:String id="Hint" DefaultValue="Open the test pane"/>
			</bt:LongStrings>
		</Resources>
	</VersionOverrides>
</OfficeApp>
`;
}
