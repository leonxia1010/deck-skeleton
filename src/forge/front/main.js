import { mount as mountComments } from './comments.js';
import { mount as mountEdit } from './edit.js';
import { isPresenter } from './host.ts';
import { mountKeys } from './keys.ts';

mountKeys();
mountComments();
if (!isPresenter) mountEdit();
