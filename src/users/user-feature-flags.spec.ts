import { DEFAULT_USER_FEATURE_FLAGS, USER_FEATURE_KEYS, normalizeUserFeatureFlags } from './user-feature-flags';

describe('user feature flags', () => {
  it('returns defaults when input is empty', () => {
    expect(normalizeUserFeatureFlags()).toEqual(DEFAULT_USER_FEATURE_FLAGS);
    expect(normalizeUserFeatureFlags(null)).toEqual(DEFAULT_USER_FEATURE_FLAGS);
  });

  it('overrides only known boolean feature flags', () => {
    const normalized = normalizeUserFeatureFlags({
      drive: false,
      notes: false,
      monitoring: true
    });

    expect(normalized.drive).toBe(false);
    expect(normalized.notes).toBe(false);
    expect(normalized.monitoring).toBe(true);

    for (const key of USER_FEATURE_KEYS) {
      if (key === 'drive' || key === 'notes' || key === 'monitoring') continue;
      expect(normalized[key]).toBe(true);
    }
  });

  it('ignores non-boolean values at runtime', () => {
    const normalized = normalizeUserFeatureFlags({
      drive: 'false' as unknown as boolean,
      storage: 0 as unknown as boolean,
      photos: undefined
    });

    expect(normalized.drive).toBe(true);
    expect(normalized.storage).toBe(true);
    expect(normalized.photos).toBe(true);
  });
});
