import { buildLayout, type BoardInput } from './layout';

self.onmessage = (messageEvent: MessageEvent<{ key: string; input: BoardInput }>) => {
  self.postMessage({ key: messageEvent.data.key, layout: buildLayout(messageEvent.data.input) });
};
