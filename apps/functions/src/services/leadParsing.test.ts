import { describe, expect, it } from 'vitest';
import { MatchType } from '@instaauto/shared';
import { matchKeyword } from './automationMatcher';
import { parseEmail, parsePhone } from './leadParsing';

describe('lead parsing', () => {
  it('finds an email inside a sentence', () => {
    expect(parseEmail("it's Me.You+x@mail.example.co.uk!")).toBe('me.you+x@mail.example.co.uk');
    expect(parseEmail('me at example dot com')).toBeNull();
    expect(parseEmail('@username')).toBeNull();
  });
  it('normalises phone numbers and rejects other digits', () => {
    expect(parsePhone('call +91 98765-43210 pls')).toBe('+919876543210');
    expect(parsePhone('(087) 123 4567')).toBe('0871234567');
    expect(parsePhone('I am 25')).toBeNull();
  });
});

describe('exact match', () => {
  it('ignores punctuation and emoji but not extra words', () => {
    expect(matchKeyword('Guide! 🙏', ['guide'], MatchType.EXACT)).toBe('guide');
    expect(matchKeyword('send me the guide', ['guide'], MatchType.EXACT)).toBeNull();
    expect(matchKeyword('🔥', ['guide'], MatchType.EXACT)).toBeNull();
  });
});
