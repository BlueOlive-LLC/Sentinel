export type NameMatch = 'exact' | 'normalized' | 'mismatch';

const LEGAL_SUFFIXES = [
  'incorporated', 'inc', 'corporation', 'corp', 'company', 'co', 'limited', 'ltd',
  'llc', 'l l c', 'llp', 'lp', 'plc', 'pllc', 'gmbh', 'ag', 'sa', 'bv', 'pty',
];

/**
 * Normalize a business name for comparison: case, punctuation, '&', extra
 * spaces and trailing legal-form suffixes are ignored.
 */
export function normalizeBusinessName(name: string): string {
  let n = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const suffix of LEGAL_SUFFIXES) {
      if (n.endsWith(` ${suffix}`)) {
        n = n.slice(0, -suffix.length - 1).trim();
        changed = true;
      }
    }
  }
  return n.replace(/^the /, '');
}

/** Compare a claimed business name with one from an evidence source. */
export function compareBusinessNames(claimed: string, evidence: string): NameMatch {
  if (claimed.trim() === evidence.trim()) return 'exact';
  return normalizeBusinessName(claimed) === normalizeBusinessName(evidence) ? 'normalized' : 'mismatch';
}
