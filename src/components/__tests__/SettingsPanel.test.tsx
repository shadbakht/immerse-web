/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { User } from '@supabase/supabase-js';
import SettingsPanel from '../SettingsPanel';

let mockIsPro = false;
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({
      single: async () => ({ data: { is_pro: mockIsPro, full_name: 'A B', username: 'ab', avatar_url: null, font_size: null } }),
    }) }) }),
  }),
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }));
jest.mock('@/contexts/LanguageProvider', () => ({
  useTranslation: () => ({ t: (k: string) => k }),
  useLanguage: () => ({ uiLanguage: 'en', setUiLanguage: jest.fn() }),
}));
jest.mock('../AppearanceSection', () => ({
  __esModule: true,
  default: () => null,
  Toggle: ({ label, hint, value, onChange }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void }) =>
    <button role="switch" aria-checked={value} aria-label={label} onClick={() => onChange(!value)}>{hint}</button>,
}));
jest.mock('../Onboarding', () => ({ __esModule: true, default: () => null }));
jest.mock('../AvatarCropDialog', () => ({ __esModule: true, default: () => null }));
jest.mock('../BlockedUsersSection', () => ({ BlockedUsersSection: () => null }));

beforeEach(() => {
  mockIsPro = false;
  window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
});

const DAY = 86_400_000;
const userAged = (days: number) =>
  ({ id: 'u1', email: 'a@example.test', created_at: new Date(Date.now() - days * DAY).toISOString(), user_metadata: {}, identities: [] }) as unknown as User;

it('offers Upgrade during the free trial, as mobile does', async () => {
  render(<SettingsPanel user={userAged(1)} />);
  await screen.findByText('settings.planTrial');
  expect(screen.getByText('settings.upgradeCta')).toBeTruthy();
});

it('offers Upgrade after the trial, but not to someone who has paid', async () => {
  const view = render(<SettingsPanel user={userAged(400)} />);
  await screen.findByText('settings.planStandard');
  expect(screen.getByText('settings.upgradeCta')).toBeTruthy();
  view.unmount();
  mockIsPro = true;
  render(<SettingsPanel user={userAged(1)} />);
  await screen.findByText('settings.planPro');
  expect(screen.queryByText('settings.upgradeCta')).toBeNull();
});

it('App language opens and closes in place, closed at first', async () => {
  render(<SettingsPanel user={userAged(400)} />);
  const row = await screen.findByRole('button', { name: /settings\.appLanguage/ });
  expect(row.textContent).toContain('English');
  expect(screen.queryByText('Français')).toBeNull();
  fireEvent.click(row);
  expect(screen.getByText('Français')).toBeTruthy();
  fireEvent.click(row);
  expect(screen.queryByText('Français')).toBeNull();
});

it('Delete Account asks twice before calling the server, and says when it failed', async () => {
  // A login page answering 200 must not pass for a deletion.
  const fetchMock = jest.fn(async () => ({ ok: true, json: async () => { throw new Error('html'); } }));
  global.fetch = fetchMock as never;
  render(<SettingsPanel user={userAged(400)} />);
  fireEvent.click(await screen.findByText('settings.deleteAccount'));
  screen.getByText('settings.deleteAccountConfirm');
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'settings.deleteAccount' }));
  screen.getByText('settings.deleteAccountFinal');
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('settings.deletePermanently'));
  expect(fetchMock).toHaveBeenCalledWith('/api/account/delete', { method: 'POST' });
  await screen.findByRole('alert');
  fireEvent.click(screen.getByText('common.cancel'));
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('guests have no Delete Account', async () => {
  render(<SettingsPanel user={null} />);
  await screen.findByText('settings.accountActions');
  expect(screen.queryByText('settings.deleteAccount')).toBeNull();
});

it('has the AI recap on until turned off, and only for signed-in readers', async () => {
  localStorage.clear();
  const view = render(<SettingsPanel user={userAged(400)} />);
  const toggle = await screen.findByRole('switch', { name: 'reminders.enableRecap' });
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(toggle.textContent).toBe('reminders.recapOffSub');
  expect(localStorage.getItem('immerse_ai_recap')).toBe('false');
  view.unmount();
  render(<SettingsPanel user={null} />);
  expect(screen.queryByRole('switch', { name: 'reminders.enableRecap' })).toBeNull();
});
