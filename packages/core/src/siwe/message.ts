/**
 * The message as text and as data.
 *
 * Text is read line by line, in the order of EIP-4361, and each value by its
 * rule of the grammar. Fields are written as text, and that text is read: one
 * reading says what a message is, whichever side it comes from.
 */
import { DateTime, Effect, Option, Result } from "effect";
import { quoted as shown } from "../internal/quoted.ts";
import { readChainId } from "../internal/readChainId.ts";
import * as Address from "../primitives/Address.ts";
import { SiweMalformed } from "./errors.ts";
import * as Grammar from "./grammar.ts";
import type { Fields, Message } from "./Siwe.ts";

const WANTS = " wants you to sign in with your Ethereum account:";

/**
 * The most characters a message has: twenty times a long page of terms, and room for a ReCap of
 * a hundred grants. What is longer is refused before it is read.
 */
const MAX_TEXT = 65_536;

/** What each field is, as it reads after "The nonce of a sign-in message is". */
const expected = {
  scheme: "the scheme of a URL, such as https",
  domain: "a host with an optional port, such as app.example.com or localhost:3000",
  address: "an address: 0x and 40 hex digits, with the EIP-55 checksum when its case is mixed",
  statement:
    "one line of the characters a URL is written with, and spaces: ASCII letters, digits and -._~:/?#[]@!$&'()*+,;=",
  uri: "an absolute URI, such as https://app.example.com/login",
  version: "1",
  chainId: "a whole number",
  nonce: "8 letters and digits or more",
  issuedAt: "a date and time of RFC 3339, such as 2026-01-31T12:00:00Z",
  expirationTime: "a date and time of RFC 3339, such as 2026-01-31T12:00:00Z",
  notBefore: "a date and time of RFC 3339, such as 2026-01-31T12:00:00Z",
  requestId: "made of the characters of a URL path, with no space and no slash",
  resources: "a list of absolute URIs",
};
type Field = keyof typeof expected;

/** How a field is called in a sentence: `expirationTime` is "expiration time". */
export const called = (field: Field) =>
  field.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);

/** What was given, between quotes: it goes in a message, and anyone can send a text. */
export const quoted = (value: string) => JSON.stringify(shown(value));

const malformed = (field: SiweMalformed["field"], message: string) =>
  Result.fail(new SiweMalformed({ field, message }));

const wrong = (field: Field, value: string) =>
  malformed(
    field,
    `The ${called(field)} of a sign-in message is ${expected[field]}: got ${quoted(value)}`,
  );

/** The value of a field when its rule reads it. */
const checked = (field: Field, is: (value: string) => boolean, value: string) =>
  value.length <= MAX_TEXT && is(value) ? Result.succeed(value) : wrong(field, value);

const read = <A>(field: Field, value: string, by: (value: string) => Option.Option<A>) =>
  Option.match(by(value), { onNone: () => wrong(field, value), onSome: (a) => Result.succeed(a) });

/** {@link parse} as a `Result`, for code that is not inside an `Effect`. */
export const parseResult = (text: string): Result.Result<Message, SiweMalformed> =>
  Result.gen(function* () {
    // A server is sent anything: the body of a request is `any`.
    if (typeof text !== "string") {
      return yield* malformed("message", `A sign-in message is a text: got ${typeof text}`);
    }
    if (text.length > MAX_TEXT) {
      return yield* malformed(
        "message",
        `A sign-in message has ${MAX_TEXT} characters at most: got ${text.length}`,
      );
    }
    const lines = text.split("\n");
    const structure = (at: number, line: string) =>
      malformed(
        "message",
        `Line ${at + 1} of a sign-in message is ${line}: got ${at < lines.length ? quoted(lines[at]!) : "the end of the message"}`,
      );

    const [heading = "", account = ""] = lines;
    if (!heading.endsWith(WANTS)) return yield* structure(0, `the domain, then "${WANTS}"`);
    const origin = heading.slice(0, -WANTS.length);
    // An authority holds no slash: what is before the first `://` is a scheme.
    const colon = origin.indexOf("://");
    const scheme =
      colon === -1 ? undefined : yield* checked("scheme", Grammar.isScheme, origin.slice(0, colon));
    const domain = yield* checked(
      "domain",
      Grammar.isAuthority,
      colon === -1 ? origin : origin.slice(colon + 3),
    );
    const address = yield* read("address", account, (value) =>
      Result.getSuccess(Address.makeResult(value)),
    );

    // An empty line, then the statement and an empty line, or that last line alone.
    if (lines[2] !== "") return yield* structure(2, "empty");
    const stated = lines[3] !== "" || lines[4] === "";
    const statement = stated
      ? yield* checked("statement", Grammar.isStatement, lines[3] ?? "")
      : undefined;
    let at = stated ? 5 : 4;
    if (lines[at - 1] !== "") return yield* structure(at - 1, "empty");

    /** The value of the next line when it starts with `label`, which is then read. */
    const next = (label: string): string | undefined => {
      const line = lines[at];
      if (line === undefined || !line.startsWith(label)) return undefined;
      at += 1;
      return line.slice(label.length);
    };
    const required = (label: string): Result.Result<string, SiweMalformed> => {
      const value = next(label);
      return value === undefined
        ? structure(at, `"${label}" and its value`)
        : Result.succeed(value);
    };

    const uri = yield* checked("uri", Grammar.isUri, yield* required("URI: "));
    yield* checked("version", (value) => value === "1", yield* required("Version: "));
    const chainId = yield* read("chainId", yield* required("Chain ID: "), readChainId);
    const nonce = yield* checked("nonce", Grammar.isNonce, yield* required("Nonce: "));
    const issuedAt = yield* read("issuedAt", yield* required("Issued At: "), Grammar.readDateTime);
    const expires = next("Expiration Time: ");
    const expirationTime =
      expires === undefined
        ? undefined
        : yield* read("expirationTime", expires, Grammar.readDateTime);
    const starts = next("Not Before: ");
    const notBefore =
      starts === undefined ? undefined : yield* read("notBefore", starts, Grammar.readDateTime);
    const request = next("Request ID: ");
    const requestId =
      request === undefined ? undefined : yield* checked("requestId", Grammar.isRequestId, request);

    let resources: Array<string> | undefined;
    if (lines[at] === "Resources:") {
      at += 1;
      resources = [];
      for (let resource = next("- "); resource !== undefined; resource = next("- ")) {
        resources.push(yield* checked("resources", Grammar.isUri, resource));
      }
    }
    if (at < lines.length) return yield* structure(at, "one more than it has");

    return {
      text,
      ...(scheme === undefined ? {} : { scheme }),
      domain,
      address,
      ...(statement === undefined ? {} : { statement }),
      uri,
      version: "1",
      chainId,
      nonce,
      issuedAt,
      ...(expirationTime === undefined ? {} : { expirationTime }),
      ...(notBefore === undefined ? {} : { notBefore }),
      ...(requestId === undefined ? {} : { requestId }),
      ...(resources === undefined ? {} : { resources }),
    };
  });

/**
 * Reads the text of a sign-in message, strictly by the ABNF of EIP-4361: the
 * order of its lines, and what each of them is made of. `text` is kept as it
 * was given, which is what was signed.
 */
export const parse = (text: string): Effect.Effect<Message, SiweMalformed> =>
  Effect.fromResult(parseResult(text));

/** The lines of a message. A statement or a request id that is empty is left out. */
const write = (fields: Fields, issuedAt: DateTime.DateTime): string => {
  const { scheme, statement, expirationTime, notBefore, requestId, resources } = fields;
  const line = (label: string, value: string | undefined) => (value ? [`${label}: ${value}`] : []);
  const time = (value: DateTime.DateTime | undefined) => value && DateTime.formatIso(value);
  return [
    `${scheme === undefined ? "" : `${scheme}://`}${fields.domain}${WANTS}`,
    Address.checksum(fields.address),
    "",
    ...(statement ? [statement] : []),
    "",
    `URI: ${fields.uri}`,
    "Version: 1",
    `Chain ID: ${fields.chainId}`,
    `Nonce: ${fields.nonce}`,
    `Issued At: ${DateTime.formatIso(issuedAt)}`,
    ...line("Expiration Time", time(expirationTime)),
    ...line("Not Before", time(notBefore)),
    ...line("Request ID", requestId),
    ...(resources === undefined ? [] : ["Resources:", ...resources.map((uri) => `- ${uri}`)]),
  ].join("\n");
};

/** The other fields that are text. A line break in one would write another line. */
const TEXTS = ["statement", "uri", "nonce", "requestId"] as const;

/**
 * Makes a sign-in message of its fields. The address is written with its
 * EIP-55 checksum, and `issuedAt` is the time of the `Clock` when it is left out.
 *
 * What it gives reads as those fields: it fails on anything EIP-4361 does not
 * write, such as a statement of two lines, before anyone is asked to sign it.
 */
export const make: (fields: Fields) => Effect.Effect<Message, SiweMalformed> = Effect.fnUntraced(
  function* (fields) {
    // Read back, `https://app.example.com` would be a scheme and a domain: it is a common slip.
    const { domain, scheme } = fields;
    yield* Effect.fromResult(checked("domain", Grammar.isAuthority, domain));
    if (scheme !== undefined) yield* Effect.fromResult(checked("scheme", Grammar.isScheme, scheme));
    for (const field of TEXTS) {
      const value = fields[field];
      if (value?.includes("\n")) return yield* Effect.fromResult(wrong(field, value));
    }
    const broken = fields.resources?.find((resource) => resource.includes("\n"));
    if (broken !== undefined) return yield* Effect.fromResult(wrong("resources", broken));
    return yield* parse(write(fields, fields.issuedAt ?? (yield* DateTime.now)));
  },
);
