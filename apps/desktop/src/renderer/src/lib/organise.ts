import type { OrganiseApplyInput } from '@berrydisco/contracts';

/** The word the organise dialog asks for, the same pattern as `DELETE` (DESIGN.md §6.4). */
export const ORGANISE_CONFIRMATION = 'ORGANISE';

/**
 * Moving a user's files needs an explicit, typed acknowledgement on top of the
 * server's own `{"confirm": true}`. Nothing here runs on the dry-run path: the
 * plan can be shown any number of times without this ever becoming true.
 */
export function canApplyOrganise(typed: string, moves: number): boolean {
  return moves > 0 && typed.trim().toUpperCase() === ORGANISE_CONFIRMATION;
}

export function organiseApplyBody(): OrganiseApplyInput {
  return { confirm: true };
}
