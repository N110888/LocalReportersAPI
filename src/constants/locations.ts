export const LOCATION_LEVELS = [
  'state',
  'district',
  'constituency',
  'mandal',
  'village_town'
] as const;

export type LocationLevel = (typeof LOCATION_LEVELS)[number];

export const LOCATION_LEVEL_ORDER: Record<LocationLevel, number> = {
  state: 0,
  district: 1,
  constituency: 2,
  mandal: 3,
  village_town: 4
};
