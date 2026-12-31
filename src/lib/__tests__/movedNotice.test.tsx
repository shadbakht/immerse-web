import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { SUPPORTED_UI_LANGUAGES } from '@immerse/i18n';
import MovedNotice from '@/components/MovedNotice';
import { MOVED_NOTICE, movedNoticeActive } from '../movedNotice';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const NOW = Date.parse('2027-01-10T00:00:00Z');

function show() {
  const el = document.createElement('div');
  act(() => createRoot(el).render(<MovedNotice host="immerseinterfaith.app" now={NOW} />));
  return el;
}

beforeEach(() => localStorage.clear());

it('has the notice in every interface language', () => {
  expect(Object.keys(MOVED_NOTICE).sort()).toEqual([...SUPPORTED_UI_LANGUAGES].sort());
});

it('is active only on the new address, until it expires', () => {
  expect(movedNoticeActive('immerseinterfaith.app', NOW)).toBe(true);
  expect(movedNoticeActive('immerseresearch.app', NOW)).toBe(false);
  expect(movedNoticeActive('localhost', NOW)).toBe(false);
  expect(movedNoticeActive('immerseinterfaith.app', Date.parse('2027-04-02T00:00:00Z'))).toBe(false);
});

it('shows once: closing it keeps it closed', () => {
  const el = show();
  expect(el.textContent).toContain('import them again here');
  act(() => el.querySelector('button')!.click());
  expect(el.textContent).toBe('');
  expect(show().textContent).toBe('');
});
