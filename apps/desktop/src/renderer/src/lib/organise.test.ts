import { describe, expect, it } from 'vitest';
import { organiseApplySchema } from '@berrydisco/contracts';
import { canApplyOrganise, ORGANISE_CONFIRMATION, organiseApplyBody } from './organise';

describe('organise confirmation', () => {
  it('requires the exact typed word, case-insensitively', () => {
    expect(canApplyOrganise(ORGANISE_CONFIRMATION, 3)).toBe(true);
    expect(canApplyOrganise('organise', 3)).toBe(true);
    expect(canApplyOrganise(' organise ', 3)).toBe(true);
  });

  it('never applies on an empty plan or a near miss', () => {
    expect(canApplyOrganise('', 3)).toBe(false);
    expect(canApplyOrganise('ORGANISE!', 3)).toBe(false);
    expect(canApplyOrganise('DELETE', 3)).toBe(false);
    expect(canApplyOrganise(ORGANISE_CONFIRMATION, 0)).toBe(false);
  });

  it('sends the contract body the server validates', () => {
    // Assert against the contract schema, not the helper's own literal: if the
    // contract body changes, this fails instead of mirroring the change.
    expect(() => organiseApplySchema.parse(organiseApplyBody())).not.toThrow();
    expect(organiseApplyBody()).toEqual(organiseApplySchema.parse({ confirm: true }));
  });
});
