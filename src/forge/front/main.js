import { mount as mountComments } from './comments.ts';
import { mount as mountEdit } from './edit.js';
import { isPresenter } from './host.ts';
import { mountKeys } from './keys.ts';
import { mountPresenter } from './presenter.ts';
import { mountTips } from './tips.ts';

mountKeys();
mountTips();
mountComments();
if (isPresenter) mountPresenter();
else mountEdit();
