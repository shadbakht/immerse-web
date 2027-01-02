/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useReadingTrail } from '../useReadingTrail';
import { loadRecaps } from '../readingRecaps';

const invoke = jest.fn();
const rpc = jest.fn();
const supabase = { functions: { invoke }, rpc } as unknown as SupabaseClient;

// Three passages 500px tall, in a box whose top edge is at 0.
function page() {
  const box = document.createElement('div');
  ['a', 'b', 'c'].forEach((id, i) => {
    const el = document.createElement('div');
    el.id = `p-${id}`;
    el.getBoundingClientRect = () => ({ top: i * 500 - box.scrollTop, bottom: (i + 1) * 500 - box.scrollTop, height: 500 }) as DOMRect;
    box.appendChild(el);
  });
  box.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
  return box;
}
const queue = () => JSON.parse(localStorage.getItem('immerse_reading_trail:u1') ?? '[]');
const scrollTo = (box: HTMLElement, y: number) => {
  box.scrollTop = y;
  box.dispatchEvent(new Event('scroll'));
  act(() => { jest.advanceTimersByTime(200); });
};

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
  invoke.mockReset().mockResolvedValue({ data: null, error: { message: 'offline' } });
  rpc.mockReset();
});
afterEach(() => jest.useRealTimers());

it('keeps what was read until it can be sent', async () => {
  const box = page();
  const { result, unmount } = renderHook(() =>
    useReadingTrail({ supabase, scrollRef: { current: box }, bookId: 'book', userId: 'u1' }));
  jest.advanceTimersByTime(20_000);
  scrollTo(box, 600);
  jest.advanceTimersByTime(10_000);
  act(() => result.current());
  scrollTo(box, 1100);
  jest.advanceTimersByTime(5_000);
  unmount();

  expect(queue().map((s: any) => s.rests)).toEqual([[['a', 20.2], ['b', 10]], [['c', 5]]]);
  expect(queue()[0].kind).toBe('passage');

  await jest.advanceTimersByTimeAsync(0);
  expect(queue()).toHaveLength(2);
  invoke.mockResolvedValue({ data: { ok: true }, error: null });
  rpc.mockResolvedValue({ data: [], error: null });
  await loadRecaps(supabase, 'u1', () => {});
  expect(queue()).toHaveLength(0);
});

it('records nothing without a user', () => {
  const box = page();
  const { unmount } = renderHook(() =>
    useReadingTrail({ supabase, scrollRef: { current: box }, bookId: 'book', userId: null }));
  jest.advanceTimersByTime(20_000);
  unmount();
  expect(localStorage.length).toBe(0);
});

it('shows a tile being written, then the finished recap', async () => {
  rpc.mockResolvedValue({ data: [{ book_id: 'x', due: true, recap: null }], error: null });
  invoke.mockResolvedValue({ data: { recaps: [{ book_id: 'x', due: false, recap: 'Done.' }] }, error: null });
  const shown: any[] = [];
  await loadRecaps(supabase, 'u1', rows => shown.push(rows.map(r => r.recap)));
  expect(shown).toEqual([[null], ['Done.']]);
});
