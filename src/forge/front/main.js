import { mount as mountComments } from "./comments.ts";
import { mount as mountEdit } from "./edit.js";
import { isPresenter, opened } from "./host.ts";
import { mountKeys } from "./keys.ts";
import { mountPresenter } from "./presenter.ts";

var settled;
try {
  mountKeys();
  mountComments();
  settled = isPresenter ? mountPresenter() : mountEdit();
} finally {
  void Promise.resolve(settled).finally(opened);
}
