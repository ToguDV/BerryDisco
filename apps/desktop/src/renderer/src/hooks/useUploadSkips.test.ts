import { describe, expect, it } from 'vitest';
import { skippedLine } from './useUploadSkips';

describe('the skipped line', () => {
  it('is a count and a noun, never a sentence', () => {
    expect(skippedLine(3)).toBe('3 files skipped');
    expect(skippedLine(1)).toBe('1 file skipped');
  });

  it('separates thousands, like every other count in the interface', () => {
    expect(skippedLine(2140)).toBe('2,140 files skipped');
  });
});
