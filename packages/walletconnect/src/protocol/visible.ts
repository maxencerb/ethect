/**
 * What is not seen in a text, or turns the rest of it around: the characters Unicode has programs
 * leave out, the marks of direction, the controls but a new line and a tab, the two separators, the
 * three marks of an annotation (U+FFF9 to U+FFFB), and the braille pattern with no dot (U+2800).
 *
 * Two of them make the emoji they are in, and stay: the one that asks for its colours, and the one
 * that joins two of them.
 */
const HIDDEN =
  /(?![\n\t])(?!(?<=\p{Extended_Pictographic})\u{FE0F})(?!(?<=[#*0-9])\u{FE0F}(?=\u{20E3}))(?!(?<=\p{Extended_Pictographic}[\u{FE0F}\p{Emoji_Modifier}]?)\u{200D}(?=\p{Extended_Pictographic}))[\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\p{Cc}\u{2028}\u{2029}\u{2800}\u{FFF9}-\u{FFFB}]/gu;

/**
 * A text with nothing hidden in it: a character that is not seen, or that turns the others around,
 * is written out, such as `⟨U+202E⟩`. With one of those, `Pay 1 : 5000` shows as `Pay 5000 : 1`.
 *
 * It is for what an app wrote, before a person reads it: the strings of typed data. The `text` of a
 * message, the name of an app and its description have been through it.
 */
export const visible = (text: string): string =>
  text.replace(HIDDEN, (character) => {
    const code = character.codePointAt(0)!.toString(16).toUpperCase();
    return `⟨U+${code.padStart(4, "0")}⟩`;
  });
