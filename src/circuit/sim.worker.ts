import { Runner, type ToRunner } from './runner';

const runner = new Runner();
let last = performance.now();

self.onmessage = (e: MessageEvent<ToRunner>) => {
  runner.handle(e.data).forEach((m) => self.postMessage(m));
};

setInterval(() => {
  const now = performance.now();
  // A sleeping tab must not come back with minutes of backlog.
  const elapsed = Math.min((now - last) / 1000, 0.1);
  last = now;
  runner.tick(elapsed).forEach((m) => self.postMessage(m));
}, 16);
