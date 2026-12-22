import { advanceDistance } from '../tapToAdvance';

describe('advanceDistance', () => {
  it('keeps two lines of the old screen', () => expect(advanceDistance(800, 30)).toBe(740));
  it('never keeps more than a quarter of a short page', () => expect(advanceDistance(200, 60)).toBe(150));
});
