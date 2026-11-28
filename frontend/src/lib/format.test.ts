import { describe, expect, it } from 'vitest';
import { humanize, isoToLocalInput, localInputToIso, pct, timeAgo } from './format';

describe('format helpers', () => {
  it('humanizes catalogue codes with medical acronyms', () => {
    expect(humanize('ICU_BED')).toBe('ICU bed');
    expect(humanize('CT_SCAN')).toBe('CT scan');
    expect(humanize('GENERAL_BED')).toBe('General bed');
    expect(humanize(null)).toBe('');
  });

  it('describes recency honestly', () => {
    expect(timeAgo(null)).toBe('never');
    expect(timeAgo(new Date().toISOString())).toBe('just now');
    expect(timeAgo(new Date(Date.now() - 2 * 3600_000).toISOString())).toMatch(/2 hours ago/);
  });

  it('round-trips datetime-local values', () => {
    const iso = '2026-12-01T08:30:00.000Z';
    expect(localInputToIso(isoToLocalInput(iso))).toBe(iso);
  });

  it('formats percentages and missing values', () => {
    expect(pct(42.4)).toBe('42%');
    expect(pct(null)).toBe('—');
  });
});
