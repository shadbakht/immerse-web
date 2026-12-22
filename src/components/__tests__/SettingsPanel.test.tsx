/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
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
jest.mock('../AppearanceSection', () => ({ __esModule: true, default: () => null }));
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
