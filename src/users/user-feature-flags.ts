export const USER_FEATURE_KEYS = [
  'drive',
  'files',
  'photos',
  'media',
  'albums',
  'shares',
  'storage',
  'calendar',
  'weather',
  'passwordManager',
  'notes',
  'mail',
  'contacts',
  'cv',
  'monitoring'
] as const;

export type UserFeatureKey = (typeof USER_FEATURE_KEYS)[number];
export type UserFeatureFlags = Record<UserFeatureKey, boolean>;

export const DEFAULT_USER_FEATURE_FLAGS: UserFeatureFlags = {
  drive: true,
  files: true,
  photos: true,
  media: true,
  albums: true,
  shares: true,
  storage: true,
  calendar: true,
  weather: true,
  passwordManager: true,
  notes: true,
  mail: true,
  contacts: true,
  cv: true,
  monitoring: true
};

export const normalizeUserFeatureFlags = (
  input?: Partial<Record<UserFeatureKey, boolean>> | null
): UserFeatureFlags => {
  const normalized: UserFeatureFlags = { ...DEFAULT_USER_FEATURE_FLAGS };
  if (!input) {
    return normalized;
  }

  for (const key of USER_FEATURE_KEYS) {
    const value = input[key];
    if (typeof value === 'boolean') {
      normalized[key] = value;
    }
  }
  return normalized;
};
