/**
 * Pure normalisation of slskd search responses into BerryDisco search results (ADR-0031).
 *
 * Peer-supplied names are hostile input: they are sanitised for display, never used to build a
 * server path, and filtered against the server's own extension allow-list and upload size cap.
 * The `remoteFilename` kept for slskd is internal — the API never returns it; a download request
 * names a result id and the server resolves it against the stored search again.
 */
import { createHash } from 'node:crypto';
import type { SoulseekSearchResult } from '@berrydisco/contracts';
import { SOULSEEK_MAX_RESULTS } from '@berrydisco/contracts';
import type { SlskdSearchResponse } from './client.js';

export interface NormalizedSoulseekResult extends SoulseekSearchResult {
  /** Exact remote path slskd must receive when enqueuing; never returned to a client. */
  remoteFilename: string;
}

export interface NormalizeSearchOptions {
  allowedExtensions: readonly string[];
  maxSizeBytes: number;
  maxResults?: number;
}

export interface NormalizedSearch {
  results: NormalizedSoulseekResult[];
  truncated: boolean;
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const LOSSLESS_EXTENSIONS = new Set(['flac', 'wav', 'aiff', 'ape', 'dsf']);

function singleLine(value: string, maxLength: number): string {
  return value.replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

export function remoteBasename(filename: string): string {
  const cleaned = filename.replace(CONTROL_CHARS, '');
  const parts = cleaned.split(/[\\/]+/).filter((part) => part.length > 0);
  const base = parts[parts.length - 1] ?? '';
  return singleLine(base, 300);
}

export function remoteFolder(filename: string): string {
  const cleaned = filename.replace(CONTROL_CHARS, '');
  const index = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'));
  if (index <= 0) return '';
  return singleLine(cleaned.slice(0, index).replace(/[\\/]+$/g, ''), 500);
}

export function extensionOf(filename: string): string {
  const base = remoteBasename(filename);
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  const extension = base.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,10}$/.test(extension) ? extension : '';
}

function finiteNonNegative(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value);
}

function positive(value: number | null | undefined): number | null {
  const rounded = finiteNonNegative(value);
  if (rounded === null || rounded === 0) return null;
  return rounded;
}

export function soulseekResultId(username: string, remoteFilename: string, sizeBytes: number): string {
  return createHash('sha256')
    .update(`${username}\0${remoteFilename}\0${sizeBytes}`)
    .digest('hex')
    .slice(0, 32);
}

export function isLosslessExtension(extension: string): boolean {
  return LOSSLESS_EXTENSIONS.has(extension.toLowerCase());
}

/** Exact contract shape without the internal remote path. */
export function toPublicSoulseekResult(result: NormalizedSoulseekResult): SoulseekSearchResult {
  return {
    id: result.id,
    username: result.username,
    filename: result.filename,
    folder: result.folder,
    format: result.format,
    sizeBytes: result.sizeBytes,
    bitrateKbps: result.bitrateKbps,
    durationMs: result.durationMs,
    sampleRateHz: result.sampleRateHz,
    bitDepth: result.bitDepth,
    lossless: result.lossless,
    freeUploadSlot: result.freeUploadSlot,
    queueLength: result.queueLength,
    uploadSpeedBps: result.uploadSpeedBps,
  };
}

function compareNullableAscending(left: number | null, right: number | null): number {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left - right;
}

function compareNullableDescending(left: number | null, right: number | null): number {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return right - left;
}

export function normalizeSearchResults(
  responses: readonly SlskdSearchResponse[],
  options: NormalizeSearchOptions,
): NormalizedSearch {
  const allowed = new Set(options.allowedExtensions.map((extension) => extension.toLowerCase()));
  const maxResults = options.maxResults ?? SOULSEEK_MAX_RESULTS;
  const seen = new Set<string>();
  const results: NormalizedSoulseekResult[] = [];
  let truncated = false;

  for (const response of responses) {
    const username = singleLine(response.username ?? '', 100);
    if (!username) {
      truncated = true;
      continue;
    }
    for (const file of response.files ?? []) {
      if (!file.filename || !Number.isFinite(file.size)) {
        truncated = true;
        continue;
      }
      const extension = (file.extension ?? extensionOf(file.filename)).replace(/^\./, '').toLowerCase();
      if (!allowed.has(extension)) {
        truncated = true;
        continue;
      }
      const sizeBytes = Math.trunc(file.size);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > options.maxSizeBytes) {
        truncated = true;
        continue;
      }
      const base = remoteBasename(file.filename);
      if (!base) {
        truncated = true;
        continue;
      }
      const displayFilename = base.toLowerCase().endsWith(`.${extension}`) ? base : `${base}.${extension}`;
      const id = soulseekResultId(username, file.filename, sizeBytes);
      if (seen.has(id)) {
        truncated = true;
        continue;
      }
      seen.add(id);
      const durationSeconds = finiteNonNegative(file.length);
      results.push({
        id,
        username,
        filename: displayFilename,
        folder: remoteFolder(file.filename),
        format: extension,
        sizeBytes,
        bitrateKbps: positive(file.bitRate),
        durationMs: durationSeconds === null ? null : durationSeconds * 1000,
        sampleRateHz: positive(file.sampleRate),
        bitDepth: positive(file.bitDepth),
        lossless: isLosslessExtension(extension),
        freeUploadSlot: Boolean(response.hasFreeUploadSlot),
        queueLength: finiteNonNegative(response.queueLength),
        uploadSpeedBps: positive(response.uploadSpeed),
        remoteFilename: file.filename,
      });
    }
  }

  results.sort((left, right) => {
    if (left.freeUploadSlot !== right.freeUploadSlot) return left.freeUploadSlot ? -1 : 1;
    if (left.lossless !== right.lossless) return left.lossless ? -1 : 1;
    const bitrate = compareNullableDescending(left.bitrateKbps, right.bitrateKbps);
    if (bitrate !== 0) return bitrate;
    const queue = compareNullableAscending(left.queueLength, right.queueLength);
    if (queue !== 0) return queue;
    if (left.sizeBytes !== right.sizeBytes) return right.sizeBytes - left.sizeBytes;
    const user = left.username.localeCompare(right.username);
    if (user !== 0) return user;
    return left.filename.localeCompare(right.filename);
  });

  if (results.length > maxResults) {
    truncated = true;
    return { results: results.slice(0, maxResults), truncated };
  }
  return { results, truncated };
}
