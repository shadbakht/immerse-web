import { fireEvent, render, screen } from '@testing-library/react';
import RecapTiles from '../RecapTiles';

jest.mock('@/contexts/LanguageProvider', () => ({ useTranslation: () => ({ t: (k: string) => k, uiLanguage: 'en' }) }));

const recap = (id: string) => ({ book_id: id, title: `Book ${id}`, recap: 'Text.', read_at: new Date().toISOString() }) as any;

it('moves to a tile from its dot and from the arrows, and hides both for a single tile', () => {
  const shown: string[] = [];
  Element.prototype.scrollIntoView = function (this: Element) { shown.push(this.textContent!.slice(0, 6)); };
  const { rerender, container } = render(<RecapTiles recaps={[recap('a'), recap('b'), recap('c')]} onOpen={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Book c' }));
  const [back, next] = container.querySelectorAll<HTMLButtonElement>('button[aria-hidden]');
  expect(back.disabled).toBe(true);
  fireEvent.click(next);
  expect(shown).toEqual(['Book c', 'Book b']);
  rerender(<RecapTiles recaps={[recap('a')]} onOpen={() => {}} />);
  expect(container.querySelector('button[aria-hidden]')).toBeNull();
});
