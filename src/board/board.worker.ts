import { buildLayout, type BoardInput } from './layout';

self.onmessage = (e: MessageEvent<{ key: string; input: BoardInput }>) => {
  self.postMessage({ key: e.data.key, layout: buildLayout(e.data.input) });
};
