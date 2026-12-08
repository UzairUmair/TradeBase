import { forwardGoogleReturn, listenForGoogleReturn } from './googleBrowserReturn';

function bus() {
  const channels: { name: string; postMessage(data: unknown): void; close(): void; onmessage: BroadcastChannel['onmessage'] }[] = [];
  const factory = (name: string) => {
    const channel = { name, onmessage: null as BroadcastChannel['onmessage'],
      postMessage(data: unknown) { channels.filter(other => other !== channel && other.name === name).forEach(other => other.onmessage?.call({} as BroadcastChannel, { data } as MessageEvent)); },
      close() { const index = channels.indexOf(channel); if (index >= 0) channels.splice(index, 1); },
    };
    channels.push(channel); return channel;
  };
  return { factory, channels };
}
const callback = 'https://app.example.test/auth-callback';
beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

test('a COOP-independent callback returns automatically and acknowledges completion', async () => {
  const transport = bus();
  const pending = listenForGoogleReturn(callback, 'one-time-state', transport.factory);
  const completed = jest.fn();
  const url = `${callback}?state=one-time-state&code=synthetic-google-code`;
  forwardGoogleReturn(url, completed, transport.factory);
  await expect(pending.completion).resolves.toBe(url);
  expect(completed).not.toHaveBeenCalled();
  pending.finish(true);
  expect(completed).toHaveBeenCalledWith(true);
  expect(transport.channels).toHaveLength(0);
});

test('concurrent sign-ins cannot deliver a callback to another Firebase state', async () => {
  const transport = bus();
  const first = listenForGoogleReturn(callback, 'first-state', transport.factory);
  const second = listenForGoogleReturn(callback, 'second-state', transport.factory);
  const resolved = jest.fn(); void second.completion.then(resolved).catch(() => undefined);
  forwardGoogleReturn(`${callback}?state=first-state&code=synthetic-code`, jest.fn(), transport.factory);
  await expect(first.completion).resolves.toContain('first-state');
  expect(resolved).not.toHaveBeenCalled();
  first.finish(true); second.cancel();
  await expect(second.completion).rejects.toThrow('cancelled');
});

test('return ignores a different origin or path even with matching state', async () => {
  const transport = bus();
  const pending = listenForGoogleReturn(callback, 'state', transport.factory);
  const resolved = jest.fn(); void pending.completion.then(resolved).catch(() => undefined);
  const sender = transport.factory(transport.channels[0].name);
  for (const url of ['https://untrusted.test/auth-callback?state=state&code=test', 'https://app.example.test/other?state=state&code=test']) sender.postMessage({ type: 'callback', url });
  await Promise.resolve(); expect(resolved).not.toHaveBeenCalled();
  pending.cancel(); sender.close();
  await expect(pending.completion).rejects.toThrow('cancelled');
});

test('cancellation closes transport and later completion is harmless', async () => {
  const transport = bus();
  const pending = listenForGoogleReturn(callback, 'state', transport.factory);
  pending.cancel(); pending.finish(true);
  await expect(pending.completion).rejects.toThrow('cancelled');
  expect(transport.channels).toHaveLength(0);
});

test('orphaned callback stops retrying and reports failure without storing proof', () => {
  const transport = bus(); const completed = jest.fn();
  forwardGoogleReturn(`${callback}?state=state&code=synthetic-code`, completed, transport.factory);
  jest.advanceTimersByTime(60000);
  expect(completed).toHaveBeenCalledWith(false);
  expect(transport.channels).toHaveLength(0);
});
