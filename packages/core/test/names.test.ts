import { describe, expect, it } from 'vitest';
import { compareBusinessNames, normalizeBusinessName } from '@blueolive/sentinel-core';

describe('business name comparison', () => {
  it('ignores case, punctuation and legal suffixes', () => {
    expect(normalizeBusinessName('Bluefin Hardware Supply, L.L.C.')).toBe('bluefin hardware supply');
    expect(compareBusinessNames('Bluefin Hardware Supply LLC', 'BLUEFIN HARDWARE SUPPLY, L.L.C.')).toBe('normalized');
  });

  it('treats & and "and" as the same', () => {
    expect(compareBusinessNames('Reyes & Daughters Inc.', 'Reyes and Daughters')).toBe('normalized');
  });

  it('reports exact and mismatched names', () => {
    expect(compareBusinessNames('Bluefin Hardware Supply LLC', 'Bluefin Hardware Supply LLC')).toBe('exact');
    expect(compareBusinessNames('Bluefin Hardware Supply LLC', 'Bluefin Hardware Holdings LLC')).toBe('mismatch');
  });
});
