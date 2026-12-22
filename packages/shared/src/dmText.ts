import { DM_BUTTON_TEXT_MAX_CHARS, DM_TEXT_MAX_BYTES } from './constants.js';

/** UTF-8 size without TextEncoder, so this stays usable in every runtime the package targets. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes;
}

/**
 * Instagram rejects the whole DM when its text is over the limit, and the limit depends on the
 * message type: plain text is capped in *bytes* (an emoji costs 4, a Devanagari letter 3), while
 * the button template used for any message with buttons is capped in characters.
 *
 * Returns a user-facing explanation, or null when the text fits.
 */
export function dmTextProblem(text: string, hasButtons: boolean): string | null {
  if (hasButtons) {
    const chars = [...text].length;
    return chars > DM_BUTTON_TEXT_MAX_CHARS
      ? `Instagram allows ${DM_BUTTON_TEXT_MAX_CHARS} characters in a message with buttons (this has ${chars}). Shorten it or remove the buttons.`
      : null;
  }
  const bytes = utf8ByteLength(text);
  return bytes > DM_TEXT_MAX_BYTES
    ? `Message is too long for Instagram: ${bytes} of ${DM_TEXT_MAX_BYTES} bytes. Emoji and non-English letters count as 2 to 4 bytes each.`
    : null;
}

/** Shortens text to what Instagram accepts, for when filled-in variables push it over the limit. */
export function fitDmText(text: string, hasButtons: boolean): string {
  if (!dmTextProblem(text, hasButtons)) return text;
  const limit = hasButtons ? DM_BUTTON_TEXT_MAX_CHARS - 1 : DM_TEXT_MAX_BYTES - 3;
  let used = 0;
  let out = '';
  for (const ch of text) {
    used += hasButtons ? 1 : utf8ByteLength(ch);
    if (used > limit) break;
    out += ch;
  }
  return `${out}…`;
}
