// The site moved from immerseresearch.app to immerseinterfaith.app. Visitors to
// the old address are forwarded here in code (src/proxy.ts), NOT with a Vercel
// domain redirect, because app versions up to 1.9.0 still call the old address
// and these paths must keep answering there directly:
//   /api/          account deletion is a POST with a login token, and a redirect
//                  to another domain drops the token
//   /.well-known/  Apple and Google refuse redirects when checking that shared
//                  /d/ links may open the app
//   /auth/         confirmation links already in inboxes, and sign-ins started
//                  before the move (their cookie belongs to the old address)
const OLD_HOSTS = new Set(['immerseresearch.app', 'www.immerseresearch.app']);
const NEW_ORIGIN = 'https://immerseinterfaith.app';
const STAYS = ['/api/', '/.well-known/', '/auth/'];

/** Where to forward a request, or null to answer it as usual. */
export function oldDomainRedirect(host: string | null, pathname: string, search: string): string | null {
  if (!host || !OLD_HOSTS.has(host.toLowerCase().replace(/:\d+$/, ''))) return null;
  if (STAYS.some(p => pathname.startsWith(p))) return null;
  return `${NEW_ORIGIN}${pathname}${search}`;
}
