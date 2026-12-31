import { oldDomainRedirect } from '../oldDomain';

const OLD = 'immerseresearch.app';
const NEW = 'https://immerseinterfaith.app';

it('forwards the old address, keeping path and query', () => {
  expect(oldDomainRedirect(OLD, '/', '')).toBe(`${NEW}/`);
  expect(oldDomainRedirect(OLD, '/', '?tab=settings')).toBe(`${NEW}/?tab=settings`);
  expect(oldDomainRedirect(OLD, '/c/abc', '?save=1')).toBe(`${NEW}/c/abc?save=1`);
  expect(oldDomainRedirect('WWW.immerseresearch.app:443', '/d/abc', '')).toBe(`${NEW}/d/abc`);
});

it.each(['/api/account/delete', '/api/stripe/webhook', '/.well-known/apple-app-site-association',
  '/.well-known/assetlinks.json', '/auth/app-confirm', '/auth/callback'])('leaves %s on the old address', (path) => {
  expect(oldDomainRedirect(OLD, path, '?code=x')).toBeNull();
});

it.each(['immerseinterfaith.app', 'localhost:3000', 'immerse-two.vercel.app', 'immerseresearch.app.evil.com', null])(
  'never forwards %s', (host) => {
    expect(oldDomainRedirect(host, '/', '')).toBeNull();
  });

it('cannot be steered to another site by the path', () => {
  expect(new URL(oldDomainRedirect(OLD, '//evil.com', '')!).host).toBe('immerseinterfaith.app');
});
