import {registerCredentialClear} from '../../lib/browser';
import {startOffice} from '../../lib/office';
import {authorizeRequests, forgetToken, openPage, signIn} from './session';

await Office.onReady();
authorizeRequests();
registerCredentialClear(forgetToken);
startOffice({signIn, openPage});
await import('../main');
