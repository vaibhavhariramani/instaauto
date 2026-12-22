/** Finds an email address in a chat message ("sure, it's me@x.com!"). */
export function parseEmail(text: string): string | null {
  const match = text.match(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/i);
  return match ? match[0].toLowerCase() : null;
}

/** Finds a phone number and strips its formatting. 7 to 15 digits, as in the E.164 standard. */
export function parsePhone(text: string): string | null {
  const match = text.match(/\+?\d[\d\s().-]{5,}\d/);
  if (!match) return null;
  const digits = match[0].replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return match[0].trim().startsWith('+') ? `+${digits}` : digits;
}
