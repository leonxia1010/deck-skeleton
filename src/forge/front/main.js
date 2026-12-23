import { mount as mountComments } from './comments.js';
import { mount as mountEdit } from './forge-edit.js';

mountComments();
if (window.name !== 'deck-pv:' + window.DECK.id) mountEdit();
