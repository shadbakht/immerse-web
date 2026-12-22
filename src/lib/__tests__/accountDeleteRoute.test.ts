/** @jest-environment node */
import { POST } from '@/app/api/account/delete/route';

const mockDelete = jest.fn();
const mockCookieUser = jest.fn();
const mockTokenUser = jest.fn();
const mockTokenClient = jest.fn((..._args: unknown[]) => ({ auth: { getUser: mockTokenUser } }));
jest.mock('@/lib/accountDeletion', () => ({ deleteAccountEverywhere: (...a: unknown[]) => mockDelete(...a) }));
jest.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: mockCookieUser } }) }));
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));
jest.mock('@supabase/supabase-js', () => ({ createClient: (...a: unknown[]) => mockTokenClient(...a) }));

const req = (headers: Record<string, string> = {}) => new Request('http://localhost/api/account/delete', { method: 'POST', headers });
const user = (id: string | null) => ({ data: { user: id ? { id } : null } });

beforeEach(() => { jest.clearAllMocks(); mockDelete.mockResolvedValue(undefined); });

it('refuses anyone not signed in', async () => {
  mockCookieUser.mockResolvedValue(user(null));
  mockTokenUser.mockResolvedValue(user(null));
  expect((await POST(req())).status).toBe(401);
  expect((await POST(req({ Authorization: 'Bearer bad' }))).status).toBe(401);
  expect(mockDelete).not.toHaveBeenCalled();
});

it('deletes the cookie user on web and the token user for the app', async () => {
  mockCookieUser.mockResolvedValue(user('web'));
  expect(await (await POST(req())).json()).toEqual({ deleted: true });
  expect(mockDelete.mock.calls[0][0].userId).toBe('web');
  mockTokenUser.mockResolvedValue(user('app'));
  await POST(req({ Authorization: 'Bearer tok' }));
  expect(mockTokenUser).toHaveBeenCalledWith('tok');
  expect(mockTokenClient.mock.calls[0][2]).toMatchObject({ global: { headers: { Authorization: 'Bearer tok' } } });
  expect(mockDelete.mock.calls[1][0].userId).toBe('app');
});

it('answers 500 when the deletion fails', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  mockCookieUser.mockResolvedValue(user('web'));
  mockDelete.mockRejectedValue(new Error('stripe down'));
  expect((await POST(req())).status).toBe(500);
  log.mockRestore();
});
