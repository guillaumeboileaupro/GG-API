export const RAW_EXTENSIONS = [
  'dng',
  'cr2',
  'cr3',
  'nef',
  'arw',
  'raf',
  'orf',
  'rw2',
  'pef',
  'srw',
  '3fr',
  'iiq'
];

export const RAW_DEFAULT_SETTINGS = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  vibrance: 0,
  saturation: 0,
  sharpening: 0,
  noiseReduction: 0,
  lensCorrection: false,
  profile: 'standard'
};

export type RawDevelopSettings = typeof RAW_DEFAULT_SETTINGS;
