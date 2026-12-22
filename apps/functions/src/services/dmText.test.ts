import { describe, expect, it } from 'vitest';
import { automationSchema, dmTextProblem, fitDmText, utf8ByteLength } from '@instaauto/shared';
import { csvCell } from './messageService';

describe('Instagram DM limits', () => {
  it('counts bytes the way Instagram does', () => {
    for (const s of ['abc', 'é', 'नमस्ते', '👋🏽']) {
      expect(utf8ByteLength(s)).toBe(Buffer.byteLength(s));
    }
  });

  it('limits plain text by bytes and button messages by characters', () => {
    expect(dmTextProblem('a'.repeat(1000), false)).toBeNull();
    expect(dmTextProblem('न'.repeat(400), false)).toMatch(/1200 of 1000 bytes/);
    expect(dmTextProblem('न'.repeat(400), true)).toBeNull();
    expect(dmTextProblem('a'.repeat(641), true)).toMatch(/640/);
  });

  it('shortens to exactly what fits', () => {
    expect([...fitDmText('👋'.repeat(700), true)]).toHaveLength(640);
    expect(Buffer.byteLength(fitDmText('👋'.repeat(700), false))).toBeLessThanOrEqual(1000);
    expect(fitDmText('short', true)).toBe('short');
  });

  it('rejects over-long button messages and non-web links on save', () => {
    const base = {
      name: 'x',
      instagramAccountId: 'a',
      reelId: 'r',
      triggerKeywords: ['k'],
      replyMessage: 'a'.repeat(700),
    };
    expect(automationSchema.safeParse(base).success).toBe(true);
    const link = { label: 'Go', url: 'https://example.com' };
    expect(automationSchema.safeParse({ ...base, ctaLinkButtons: [link] }).success).toBe(false);
    expect(
      automationSchema.safeParse({
        ...base,
        replyMessage: 'hi',
        ctaLinkButtons: [{ label: 'Go', url: 'javascript:alert(1)' }],
      }).success,
    ).toBe(false);
  });
});

describe('csvCell', () => {
  it('quotes separators and defuses spreadsheet formulas', () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell('@user')).toBe("'@user");
    expect(csvCell(-1)).toBe('-1');
    expect(csvCell(null)).toBe('');
  });
});
