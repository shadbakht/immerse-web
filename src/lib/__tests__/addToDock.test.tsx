import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { SUPPORTED_UI_LANGUAGES } from '@immerse/i18n';
import AddToDockTip from '@/components/AddToDockTip';
import { ADD_TO_DOCK, canAddToDock } from '../addToDock';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const SAFARI = `${MAC} Version/27.0 Safari/605.1.15`;

it('is offered in Safari 17+ on a Mac only', () => {
  expect(canAddToDock(SAFARI, 0, false)).toBe(true);
  expect(canAddToDock(`${MAC} Version/17.0 Safari/605.1.15`, 0, false)).toBe(true);
  expect(canAddToDock(`${MAC} Version/16.6 Safari/605.1.15`, 0, false)).toBe(false);
  expect(canAddToDock(SAFARI, 5, false)).toBe(false); // iPad
  expect(canAddToDock(SAFARI, 0, true)).toBe(false);  // already installed
  expect(canAddToDock(`${MAC} Chrome/140.0.0.0 Safari/537.36`, 0, false)).toBe(false);
  expect(canAddToDock(`${MAC} Chrome/140.0.0.0 Safari/537.36 Edg/140.0`, 0, false)).toBe(false);
  expect(canAddToDock('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0', 0, false)).toBe(false);
  expect(canAddToDock('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', 5, false)).toBe(false);
});

it('covers every interface language', () => {
  expect(Object.keys(ADD_TO_DOCK).sort()).toEqual([...SUPPORTED_UI_LANGUAGES].sort());
});

it('opens and closes the instructions', () => {
  window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
  Object.defineProperty(navigator, 'userAgent', { value: SAFARI, configurable: true });
  Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true });
  const el = document.createElement('div');
  act(() => createRoot(el).render(<AddToDockTip />));
  expect(el.textContent).toBe('Add to Dock');
  act(() => el.querySelector('button')!.click());
  expect(el.textContent).toContain('File\u00a0> Add to Dock');
  act(() => el.querySelector('button')!.click());
  expect(el.textContent).toBe('Add to Dock');
});
