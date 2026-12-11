/**
 * The capability gate, as a screen sees it.
 *
 * `API.md` §9 is the rule: feature-gate on `capabilities` from `GET /server/info`, never on
 * `version`, and ignore strings this client does not know (AC-03). Two states are not one:
 *
 * * `loading` — the first `/server/info` is still outstanding, so the screen must not flash
 *   "unavailable" and then replace it with a field;
 * * `available` — the server advertised the capability.
 *
 * A screen receives this as a prop so it renders from a value, not from a hook: the route owns
 * the hook, and the screen test owns the value.
 */
export type CapabilityGate = {
  available: boolean;
  loading: boolean;
};

/** The capabilities this client gates a surface on. Unknown strings stay unknown. */
export type GatedCapability = 'search' | 'stats.detail' | 'recommendations';

export const capabilityLoading: CapabilityGate = { available: false, loading: true };
export const capabilityAbsent: CapabilityGate = { available: false, loading: false };
export const capabilityPresent: CapabilityGate = { available: true, loading: false };
