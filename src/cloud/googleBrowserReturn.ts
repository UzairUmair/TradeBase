// BroadcastChannel survives COOP's severed window.opener while keeping SQLite's
// cross-origin isolation. Only the original runtime exchanges the one-time code.
type Channel = Pick<BroadcastChannel, 'postMessage' | 'close' | 'onmessage'>;
type ChannelFactory = (name: string) => Channel;
const channelName = (state: string | null) => `tradebase.google.return.v1:${state ?? 'pkce'}`;
const createChannel: ChannelFactory = name => new BroadcastChannel(name);

export function listenForGoogleReturn(callback: string, state: string | null, factory = createChannel) {
  const expected = new URL(callback);
  const channel = factory(channelName(state));
  let consumed = false;
  let closed = false;
  let resolve!: (url: string) => void;
  let reject!: (error: Error) => void;
  const completion = new Promise<string>((accept, fail) => { resolve = accept; reject = fail; });
  // Register rejection handling immediately, including before the browser opens.
  void completion.catch(() => undefined);
  const timer = setTimeout(() => cancel('Google sign-in expired. Please try again.'), 300000);
  const close = () => { closed = true; clearTimeout(timer); channel.onmessage = null; channel.close(); };
  const cancel = (message = 'Google sign-in cancelled.') => { close(); reject(new Error(message)); };
  channel.onmessage = event => {
    const data = event.data;
    if (closed || consumed || !data || data.type !== 'callback' || typeof data.url !== 'string' || data.url.length > 8192) return;
    try {
      const url = new URL(data.url);
      if (url.origin !== expected.origin || url.pathname !== expected.pathname || url.username || url.password || url.hash
        || url.searchParams.get('state') !== state
        || (!url.searchParams.has('code') && !url.searchParams.has('error'))
        || [...url.searchParams.keys()].some((key, index, keys) => keys.indexOf(key) !== index)) return;
      consumed = true;
      clearTimeout(timer);
      resolve(data.url);
    } catch { /* Ignore unrelated or malformed messages. */ }
  };
  return { completion, cancel, finish: (success: boolean) => { if (!closed) { channel.postMessage({ type: 'complete', success }); close(); } } };
}

export function forwardGoogleReturn(url: string, completed: (success: boolean) => void, factory = createChannel) {
  const returned = new URL(url);
  if (returned.hash || returned.username || returned.password || url.length > 8192
    || !['/auth-callback', '/cloud/oauth'].includes(returned.pathname)
    || (!returned.searchParams.has('code') && !returned.searchParams.has('error'))) throw new Error('Start Google sign-in again.');
  const channel = factory(channelName(returned.searchParams.get('state')));
  const send = () => channel.postMessage({ type: 'callback', url });
  const interval = setInterval(send, 300);
  const timer = setTimeout(() => { stop(); completed(false); }, 60000);
  const stop = () => { clearInterval(interval); clearTimeout(timer); channel.onmessage = null; channel.close(); };
  channel.onmessage = event => {
    if (event.data?.type !== 'complete' || typeof event.data.success !== 'boolean') return;
    stop(); completed(event.data.success);
  };
  send();
  return stop;
}
