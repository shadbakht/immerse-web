jest.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));

import { pillFor, ownerLabel, type ImportedInfo } from '../importedMeta';

const info = (over: Partial<ImportedInfo> = {}): ImportedInfo => ({
  communityId: 'c1', ownerId: 'u1', ownerName: 'Ann', updatedAt: '2026-12-10T00:00:00Z', followed: true, ...over,
});

describe('pillFor', () => {
  it('is New when a followed account\'s item was never opened', () => {
    expect(pillFor(info(), {})).toBe('new');
  });
  it('is Updated when the publisher changed it after the last open', () => {
    expect(pillFor(info({ updatedAt: '2026-12-12T00:00:00Z' }), { c1: '2026-12-10T00:00:00Z' })).toBe('updated');
  });
  it('is nothing once seen', () => {
    expect(pillFor(info(), { c1: '2026-12-10T00:00:00Z' })).toBeNull();
  });
  it('is nothing for an account that is no longer followed', () => {
    expect(pillFor(info({ followed: false }), {})).toBeNull();
  });
  it('is nothing without info', () => {
    expect(pillFor(undefined, {})).toBeNull();
  });
});

describe('ownerLabel', () => {
  it('prefers the full name, then @username', () => {
    expect(ownerLabel({ full_name: ' Ann Lee ', username: 'ann' })).toBe('Ann Lee');
    expect(ownerLabel({ full_name: null, username: 'ann' })).toBe('@ann');
    expect(ownerLabel(null)).toBeNull();
  });
});
