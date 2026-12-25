/*!
 * Ported from @adraffy/ens-normalize, the reference implementation of ENSIP-15.
 *
 * MIT License
 *
 * Copyright (c) 2021 Andrew Raffensperger
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
/**
 * ENSIP-15: the one spelling of a name, or why it has none. `Vitalik.ETH` and
 * `vitalik.eth` are one name, and a name made to look like another is refused.
 *
 * A port of `ens_normalize` in `src/lib.js` of the reference implementation.
 * Where that one throws, this one gives a `Result`, with the same message.
 */
import { Result } from "effect";
import { maxMarks } from "./data.ts";
import { nfc, nfd } from "./forms.ts";
import { type EmojiNode, FE0F, type Group, has, rules } from "./rules.ts";
import { braced, codePointsOf, printable, quoted, textOf } from "./text.ts";

const HYPHEN = 0x2d;
const UNDERSCORE = 0x5f;

/** A run of a label: an emoji sequence, or text in Normalisation Form C. */
interface Token {
  readonly emoji: boolean;
  readonly codePoints: ReadonlyArray<number>;
}

/** A character as a message names it: itself when it prints, then its code point. */
const named = (codePoint: number): string =>
  (rules().escaped.has(codePoint) ? "" : `${quoted(printable([codePoint]))} `) + braced(codePoint);

const disallowed = (codePoint: number) => `disallowed character: ${named(codePoint)}`;

const placement = (where: string) => `illegal placement: ${where}`;

/** A character that the script of a label does not have. The script it comes from is named when it has one. */
const mixture = (group: Group, codePoint: number): string => {
  const from = rules().groups.find((other) => other.primary.has(codePoint));
  return `illegal mixture: ${group.name} + ${from ? `${from.name} ` : ""}${named(codePoint)}`;
};

/** The longest emoji sequence that starts at `start`, and where it ends. */
const emojiAt = (input: ReadonlyArray<number>, start: number) => {
  let node: EmojiNode | undefined = rules().emoji;
  let found: { readonly emoji: ReadonlyArray<number>; readonly end: number } | undefined;
  for (let index = start; index < input.length; index++) {
    node = node.next.get(input[index]!);
    if (!node) break;
    if (node.emoji) found = { emoji: node.emoji, end: index + 1 };
  }
  return found;
};

/**
 * A label as runs of emoji and of text. A valid character is kept, a mapped
 * one replaced, an ignored one dropped: any other is refused. An emoji loses
 * its selectors.
 */
const tokensOf = (input: ReadonlyArray<number>): Result.Result<Array<Token>, string> => {
  const { valid, mapped, ignored } = rules();
  const tokens: Array<Token> = [];
  let text: Array<number> = [];
  const endText = () => {
    if (text.length > 0) tokens.push({ emoji: false, codePoints: nfc(text) });
    text = [];
  };
  for (let index = 0; index < input.length;) {
    const found = emojiAt(input, index);
    if (found) {
      endText();
      tokens.push({ emoji: true, codePoints: found.emoji.filter((cp) => cp !== FE0F) });
      index = found.end;
      continue;
    }
    const codePoint = input[index++]!;
    const replacement = mapped.get(codePoint);
    if (valid.has(codePoint)) text.push(codePoint);
    else if (replacement) text.push(...replacement);
    else if (!ignored.has(codePoint)) return Result.fail(disallowed(codePoint));
  }
  endText();
  return Result.succeed(tokens);
};

/** An underscore is allowed at the start of a label only. */
const underscores = (label: ReadonlyArray<number>): string | undefined => {
  for (let index = label.lastIndexOf(UNDERSCORE); index > 0;) {
    if (label[--index] !== UNDERSCORE) return "underscore allowed only at start";
  }
  return undefined;
};

/** `xn--` and its kind: an ASCII label has no hyphens in third and fourth place. */
const extension = (label: ReadonlyArray<number>): string | undefined =>
  label.length >= 4 && label[2] === HYPHEN && label[3] === HYPHEN
    ? `invalid label extension: "${textOf(label.slice(0, 4))}"`
    : undefined;

/** A fenced character, an apostrophe for one, is not first, not last, and not beside another. */
const fences = (label: ReadonlyArray<number>): string | undefined => {
  const { fenced } = rules();
  let previous = fenced.get(label[0]!);
  if (previous) return placement(`leading ${previous}`);
  let last = -1;
  for (let index = 1; index < label.length; index++) {
    const fence = fenced.get(label[index]!);
    if (!fence) continue;
    if (last === index) return placement(`${previous} + ${fence}`);
    last = index + 1;
    previous = fence;
  }
  return last === label.length ? placement(`trailing ${previous}`) : undefined;
};

/** The script that has every character of a label: the first there is, in the order of the rules. */
const groupOf = (unique: ReadonlyArray<number>): Result.Result<Group, string> => {
  const all = rules().groups;
  let groups: ReadonlyArray<Group> = all;
  for (const codePoint of unique) {
    const having = groups.filter((group) => has(group, codePoint));
    if (having.length === 0) {
      // made of valid parts, and no script has it once composed: or no script has all of these
      return Result.fail(
        all.some((group) => has(group, codePoint))
          ? mixture(groups[0]!, codePoint)
          : disallowed(codePoint),
      );
    }
    groups = having;
    if (having.length === 1) break;
  }
  return Result.succeed(groups[0]!);
};

/** Non-spacing marks that follow one another: none twice, and no more than `maxMarks`. */
const marks = (text: ReadonlyArray<number>): string | undefined => {
  const { nonSpacing } = rules();
  const decomposed = nfd(text);
  for (let start = 1; start < decomposed.length; start++) {
    if (!nonSpacing.has(decomposed[start]!)) continue;
    let end = start + 1;
    for (; end < decomposed.length && nonSpacing.has(decomposed[end]!); end++) {
      const mark = decomposed[end]!;
      if (decomposed.slice(start, end).includes(mark)) {
        return `duplicate non-spacing marks: ${named(mark)}`;
      }
    }
    if (end - start > maxMarks) {
      const run = quoted(printable(decomposed.slice(start - 1, end)));
      return `excessive non-spacing marks: ${run} (${end - start}/${maxMarks})`;
    }
    start = end;
  }
  return undefined;
};

/** Every character of the text is of the script, and its marks are few. */
const inGroup = (group: Group, text: ReadonlyArray<number>): string | undefined => {
  const foreign = text.find((codePoint) => !has(group, codePoint));
  if (foreign !== undefined) return mixture(group, foreign);
  return group.countsMarks ? marks(text) : undefined;
};

/**
 * A label that could be written whole in another script, with characters that
 * look the same, is refused: `ape` in Cyrillic letters reads as Latin.
 */
const confusable = (group: Group, unique: ReadonlyArray<number>): string | undefined => {
  const { wholes } = rules();
  let makers: ReadonlyArray<Group> | undefined;
  const shared: Array<number> = [];
  for (const codePoint of unique) {
    const whole = wholes.get(codePoint);
    // a character of this script alone, with no look-alike, settles it
    if (whole === "unique") return undefined;
    if (!whole) {
      shared.push(codePoint);
      continue;
    }
    const lookAlikes = whole.lookAlikes.get(codePoint)!;
    makers = makers ? makers.filter((other) => lookAlikes.has(other)) : [...lookAlikes];
    if (makers.length === 0) return undefined;
  }
  const other = makers?.find((maker) => shared.every((codePoint) => has(maker, codePoint)));
  return other && `whole-script confusable: ${group.name}/${other.name}`;
};

/** What a label of several runs, or of other than ASCII, must hold to: one script, marks in their place. */
const scripted = (
  tokens: ReadonlyArray<Token>,
  label: ReadonlyArray<number>,
): string | undefined => {
  const { combining } = rules();
  const text = tokens.flatMap((token) => (token.emoji ? [] : token.codePoints));
  // nothing but emoji
  if (text.length === 0) return undefined;
  if (combining.has(label[0]!)) return placement("leading combining mark");
  for (let index = 1; index < tokens.length; index++) {
    const { emoji, codePoints } = tokens[index]!;
    if (emoji || !combining.has(codePoints[0]!)) continue;
    const before = textOf(tokens[index - 1]!.codePoints);
    return placement(`emoji + combining mark: "${before} + ${printable([codePoints[0]!])}"`);
  }
  const unique = [...new Set(text)];
  return (
    fences(label) ??
    Result.match(groupOf(unique), {
      onFailure: (reason) => reason,
      onSuccess: (group) => inGroup(group, text) ?? confusable(group, unique),
    })
  );
};

/** A label normalised, or the reason it cannot be. */
const normalizeLabel = (input: ReadonlyArray<number>): Result.Result<Array<number>, string> =>
  Result.flatMap(tokensOf(input), (tokens) => {
    if (tokens.length === 0) return Result.fail("empty label");
    const output = tokens.flatMap((token) => token.codePoints);
    // Plain ASCII has no mark, no fence and no look-alike: only its hyphens are checked.
    const ascii = tokens.length === 1 && !tokens[0]!.emoji && output.every((cp) => cp < 0x80);
    const reason = underscores(output) ?? (ascii ? extension(output) : scripted(tokens, output));
    return reason === undefined ? Result.succeed(output) : Result.fail(reason);
  });

/**
 * A name of letters, digits and hyphens of ASCII: its normal form is itself in lowercase, but for
 * a label that starts as `xn--` does. Most names are, and this one answer needs no table: reading
 * the tables takes a tenth of a second the first time, and more on a phone.
 */
const PLAIN = /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*$/;
const EXTENSION = /(?:^|\.)[^.]{2}--/;

/**
 * The normalised form of a name, or the reason it has none, as the reference
 * implementation words it: `underscore allowed only at start`, after
 * `Invalid label "a_b": ` when the name has several labels. It never throws.
 * The empty name is the root, and is its own normal form.
 */
export const normalize = (name: string): Result.Result<string, string> => {
  if (name === "") return Result.succeed("");
  if (PLAIN.test(name) && !EXTENSION.test(name)) return Result.succeed(name.toLowerCase());
  const labels = name.split(".").map(codePointsOf);
  const normalized: Array<string> = [];
  for (const input of labels) {
    const output = normalizeLabel(input);
    if (Result.isFailure(output)) {
      // a name of one label is not printed again
      const reason = output.failure;
      return Result.fail(
        labels.length === 1 ? reason : `Invalid label ${quoted(printable(input, 63))}: ${reason}`,
      );
    }
    normalized.push(textOf(output.success));
  }
  return Result.succeed(normalized.join("."));
};
