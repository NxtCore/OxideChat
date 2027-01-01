import {registerCredentialClear} from '../../lib/browser';
import {startOffice} from '../../lib/office';
import {copyWithCommand} from './copy';
import {authorizeRequests, forgetToken, openPage, signIn} from './session';
import {runWordTool} from './word';

await Office.onReady();
authorizeRequests();
copyWithCommand();
registerCredentialClear(forgetToken);
startOffice({app: 'word', runTool: runWordTool, signIn, openPage});
await import('../main');
