import {host} from 'nsh';
import {setUpdatesMock} from '../lib/shell';
import {createUpdatesMock, type MockOptions} from './shell-mock';

const mock = createUpdatesMock((host.params ?? {}) as MockOptions);
setUpdatesMock(mock.updates);
await import('../shell.tsx');
