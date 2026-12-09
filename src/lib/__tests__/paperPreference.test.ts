/** @jest-environment jsdom */
import { currentPaper, setPaperChoice, getPaperChoice } from '../exportShared';

describe('paper preference persistence (web)', () => {
  beforeEach(() => localStorage.clear());
  it('stores the pick and uses it for later exports', () => {
    expect(getPaperChoice()).toBeNull();
    setPaperChoice('A4');
    expect(localStorage.getItem('immerse.exportPaper')).toBe('A4');
    expect(currentPaper().css).toBe('A4');
    setPaperChoice('letter');
    expect(currentPaper().css).toBe('letter');
  });
});
