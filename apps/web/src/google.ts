// Sign in with Google, without loading any Google code into this page. Google opens in its own window, sends that window
// back to us with a signed answer, and the window hands the answer to the page that asked. This page stays connected meanwhile.
const channel = new BroadcastChannel('outis-google');
export type Answer = { state: string; idToken?: string };

/** Opens Google's page. `nonce` ties the signed answer to one note or backup. Returns false if the browser blocked the window. */
export function openGoogle(clientId: string, nonce: string, state: string, sameTab = false): boolean {
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  // `openid` alone: Google confirms that this is one account, and shares no name or email address.
  // Google compares the redirect address letter by letter: it is registered without a slash at the end.
  u.search = new URLSearchParams({ client_id: clientId, redirect_uri: location.origin, response_type: 'id_token', scope: 'openid', prompt: 'select_account', nonce, state }).toString();
  if (sameTab) { location.assign(u); return true; }
  return window.open(u, 'outis-google', 'popup,width=480,height=680') !== null;
}
/** Google's answer, if this page load is one. Removed from the address bar at once. */
export function readAnswer(): Answer | null {
  const p = new URLSearchParams(location.hash.slice(1)), state = p.get('state');
  if (!state || !(p.has('id_token') || p.has('error'))) return null;
  history.replaceState(null, '', location.pathname);
  return { state, idToken: p.get('id_token') ?? undefined };
}
/** Offers the answer to the page that asked. False if no page takes it, because the sign-in happened in this same tab. */
export function handOver(a: Answer): Promise<boolean> {
  return new Promise((done) => {
    const c = new BroadcastChannel('outis-google'), end = (v: boolean) => { clearTimeout(t); c.close(); done(v); };
    const t = setTimeout(() => end(false), 1500);
    c.onmessage = (e) => { if (e.data.taken === a.state) end(true); };
    c.postMessage(a);
  });
}
export function onAnswer(take: (a: Answer) => boolean) {
  channel.onmessage = (e) => { if (e.data.state && take(e.data as Answer)) channel.postMessage({ taken: e.data.state }); };
}
