import { mount as mountComments } from './comments.js';
import { mount as mountEdit } from './edit.js';
import { isPresenter } from './host.ts';

mountComments();
if (!isPresenter) mountEdit();
