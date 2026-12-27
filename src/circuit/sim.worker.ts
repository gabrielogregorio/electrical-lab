import { Runner, type ToRunner } from './runner';

const runner = new Runner();
let last = performance.now();

self.onmessage = (messageEvent: MessageEvent<ToRunner>) => {
  runner.handle(messageEvent.data).forEach((message) => self.postMessage(message));
};

setInterval(() => {
  const now = performance.now();
  // A sleeping tab must not come back with minutes of backlog.
  const elapsed = Math.min((now - last) / 1000, 0.1);
  last = now;
  runner.tick(elapsed).forEach((message) => self.postMessage(message));
}, 16);
