import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import {
  genrePatchSchema,
  ipcChannels,
  type ErrorCode,
  playlistCreateSchema,
  relatedArtistQuerySchema,
  smartRulesSchema,
  soulseekDownloadRequestSchema,
  soulseekDownloadListQuerySchema,
  soulseekSearchRequestSchema,
  trackQuerySchema,
  uploadCancelAllResultSchema,
  uploadRowSchema,
  validateRules,
} from './index.js';

describe('smart rules', () => {
  it('parses a closed all/any rule tree', () => {
    const parsed = smartRulesSchema.parse({
      all: [
        { field: 'year', op: 'gte', value: 2010 },
        { field: 'genre', op: 'eq', value: 'techno' },
      ],
    });
    expect(validateRules(parsed)).toEqual([]);
  });

  it('accepts the metadataConfidence field used by Needs review', () => {
    const parsed = smartRulesSchema.parse({
      all: [{ field: 'metadataConfidence', op: 'eq', value: 'low' }],
    });
    expect(validateRules(parsed)).toEqual([]);
  });

  it('rejects nested groups and both all/any', () => {
    expect(() => smartRulesSchema.parse({ all: [], any: [] })).toThrow();
    expect(() =>
      smartRulesSchema.parse({ all: [{ all: [{ field: 'year', op: 'eq', value: 1 }] }] }),
    ).toThrow();
  });

  it('rejects type-invalid values', () => {
    const parsed = smartRulesSchema.parse({
      any: [
        { field: 'genre', op: 'gt', value: 3 },
        { field: 'year', op: 'withinDays', value: 1 },
      ],
    });
    const errors = validateRules(parsed);
    expect(errors.length).toBe(2);
    expect(errors[0]?.field).toBe('rules[0].value');
  });

  it('requires rules for smart playlists and rejects them for manual playlists', () => {
    expect(() =>
      playlistCreateSchema.parse({ name: 'Smart', isSmart: true }),
    ).toThrow();
    expect(() =>
      playlistCreateSchema.parse({ name: 'Manual', rules: { all: [{ field: 'year', op: 'eq', value: 2020 }] } }),
    ).toThrow();
  });
});

describe('query schemas', () => {
  it('applies defaults', () => {
    const parsed = trackQuerySchema.parse({});
    expect(parsed.limit).toBe(50);
    expect(parsed.sort).toBe('title');
  });

  it('rejects more than 200 items per page', () => {
    expect(() => trackQuerySchema.parse({ limit: '201' })).toThrow();
  });

  it('accepts negative sorts', () => {
    expect(trackQuerySchema.parse({ sort: '-playCount' }).sort).toBe('-playCount');
  });

  it('defaults the related-artists limit to 8 and refuses values above 50', () => {
    expect(relatedArtistQuerySchema.parse({}).limit).toBe(8);
    expect(relatedArtistQuerySchema.parse({ limit: '4' }).limit).toBe(4);
    expect(() => relatedArtistQuerySchema.parse({ limit: '51' })).toThrow();
    expect(() => relatedArtistQuerySchema.parse({ limit: '0' })).toThrow();
  });
});

describe('the upload cancel-all channel', () => {
  it('is one channel, named with the rest of the upload surface', () => {
    expect(ipcChannels.uploadCancelAll).toBe('berry:upload:cancel-all');
    expect(ipcChannels.uploadCancelAll).not.toBe(ipcChannels.uploadCancel);
  });

  it('carries one count, and nothing else', () => {
    expect(uploadCancelAllResultSchema.parse({ cancelled: 12 })).toEqual({ cancelled: 12 });
    expect(uploadCancelAllResultSchema.parse({ cancelled: 0 })).toEqual({ cancelled: 0 });
    expect(() => uploadCancelAllResultSchema.parse({ cancelled: -1 })).toThrow();
    expect(() => uploadCancelAllResultSchema.parse({ cancelled: 1.5 })).toThrow();
    // No path, no id list, no token: the renderer cannot name what it stops.
    expect(() => uploadCancelAllResultSchema.parse({ cancelled: 1, paths: ['/music'] })).toThrow();
  });

  it('types a waiting row with the wait, not a failure code', () => {
    const row = {
      id: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99',
      serverUrl: 'http://localhost:8080',
      path: '/music/a.flac',
      filename: 'a.flac',
      sizeBytes: 20,
      sha256: null,
      status: 'queued',
      errorCode: null,
      trackId: null,
      trackTitle: null,
      existingTrackId: null,
      bytesSent: 0,
      receivedBytes: 0,
      progress: 0,
      resets: 0,
      retryAfterMs: 2_580_000,
      createdAt: '2026-12-05T10:00:00.000Z',
      updatedAt: '2026-12-05T10:00:00.000Z',
    };
    expect(uploadRowSchema.parse(row).retryAfterMs).toBe(2_580_000);
    expect(() => uploadRowSchema.parse({ ...row, retryAfterMs: -5 })).toThrow();
  });
});

describe('the Error envelope error codes (openapi.yaml Error.error.code)', () => {
  const repoRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
  const read = (relative: string): string => readFileSync(resolve(repoRoot, relative), 'utf8');

  function documentedErrorCodes(): string[] {
    const spec = parse(read('docs/api/openapi.yaml')) as {
      components: {
        schemas: {
          Error: { properties: { error: { properties: { code: { enum: string[] } } } } };
        };
      };
    };
    return spec.components.schemas.Error.properties.error.properties.code.enum;
  }

  function generatedErrorCodes(): string[] {
    const source = read('packages/contracts/src/generated/openapi.d.ts');
    const union = /code: ("[a-z_]+"(?: \| "[a-z_]+")+);/.exec(source)?.[1] ?? '';
    return [...union.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]!);
  }

  it('the generated Error.code union matches the document enum', () => {
    expect(new Set(generatedErrorCodes())).toEqual(new Set(documentedErrorCodes()));
  });

  it('derives ErrorCode from the generated Error schema instead of a hand-written union', () => {
    const source = read('packages/contracts/src/index.ts');
    const declaration = /export type ErrorCode\s*=\s*([\s\S]*?);/.exec(source)?.[1] ?? '';
    expect(declaration.trim()).toBe("Schema['Error']['error']['code']");
    const documented = documentedErrorCodes();
    expect(documented.length).toBeGreaterThan(0);
    for (const code of documented) {
      expect(declaration, `ErrorCode must not hand-list ${code}`).not.toContain(`'${code}'`);
    }
  });

  it('the exported ErrorCode type accepts every documented code, including method_not_allowed', () => {
    const documented = documentedErrorCodes();
    const accepts = (code: ErrorCode): ErrorCode => code;
    for (const code of documented) {
      expect(accepts(code as ErrorCode)).toBe(code);
    }
    expect(documented).toContain('method_not_allowed');
    expect(accepts('method_not_allowed')).toBe('method_not_allowed');
  });

  it('every code the API error factories emit is in the document enum', () => {
    const documented = documentedErrorCodes();
    const source = read('apps/api/src/lib/errors.ts');
    const emitted = [...source.matchAll(/new ApiError\(\s*\d+\s*,\s*'([a-z_]+)'/g)].map(
      (match) => match[1]!,
    );
    expect(emitted.length).toBeGreaterThan(0);
    expect(emitted.filter((code) => !documented.includes(code))).toEqual([]);
  });
});

describe('genrePatchSchema bounds (openapi.yaml GenrePatch.name maxLength 120)', () => {
  it('rejects a genre name the document forbids', () => {
    expect(() => genrePatchSchema.parse({ name: 'x'.repeat(121) })).toThrow();
    expect(genrePatchSchema.parse({ name: 'x'.repeat(120) }).name).toHaveLength(120);
  });
});

describe('soulseek request schemas', () => {
  it('trims the query and enforces the 1-200 character bound', () => {
    expect(soulseekSearchRequestSchema.parse({ query: '  xtal  ' }).query).toBe('xtal');
    expect(() => soulseekSearchRequestSchema.parse({ query: '   ' })).toThrow();
    expect(() => soulseekSearchRequestSchema.parse({ query: 'x'.repeat(201) })).toThrow();
    expect(() => soulseekSearchRequestSchema.parse({ query: 'x', extra: true })).toThrow();
  });

  it('requires a uuid search id and a 32-hex result id', () => {
    const valid = {
      searchId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71',
      resultId: '6f1c9a0b2d3e4f5061728394a5b6c7d8',
    };
    expect(soulseekDownloadRequestSchema.parse(valid)).toEqual(valid);
    expect(() => soulseekDownloadRequestSchema.parse({ ...valid, resultId: 'abc' })).toThrow();
    expect(() => soulseekDownloadRequestSchema.parse({ ...valid, searchId: 'x' })).toThrow();
    expect(soulseekDownloadListQuerySchema.parse({}).limit).toBe(50);
    expect(soulseekDownloadListQuerySchema.parse({ limit: '200' }).limit).toBe(200);
    expect(() => soulseekDownloadListQuerySchema.parse({ limit: '201' })).toThrow();
  });
});
