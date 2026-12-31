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

/** What came instead: a text between quotes, and of anything else what it is. */
const got = (value: unknown) =>
  typeof value === "string" ? quoted(value) : value === null ? "null" : typeof value;

const wrong = (field: Field, value: unknown, is = expected[field]) =>
  malformed(field, `The ${called(field)} of a sign-in message is ${is}: got ${got(value)}`);

/** The value of a field when its rule reads it. */
const checked = (field: Field, is: (value: string) => boolean, value: string) =>
  value.length <= MAX_TEXT && is(value) ? Result.succeed(value) : wrong(field, value);

const read = <A>(field: Field, value: string, by: (value: string) => Option.Option<A>) =>
  Option.match(by(value), { onNone: () => wrong(field, value), onSome: (a) => Result.succeed(a) });

const readAddress = (value: string) =>
  read("address", value, (text) => Result.getSuccess(Address.makeResult(text)));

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
    const address = yield* readAddress(account);
    // Some wallets know no sign-in in a text with another form of it, and warn of no other site.
    const written = Address.checksum(address);
    if (account !== written) {
      return yield* wrong("address", account, `written with its EIP-55 checksum, ${written}`);
    }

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

/** The lines of a message. An empty statement has a line of its own, and an empty request id too. */
const write = (fields: Fields, address: Address.Address, issuedAt: DateTime.DateTime): string => {
  const { scheme, statement, expirationTime, notBefore, requestId, resources } = fields;
  // `null` is what an answer in JSON has for a field that is not there
  const line = (label: string, value: string | null | undefined) =>
    value == null ? [] : [`${label}: ${value}`];
  const time = (value: DateTime.DateTime | undefined) => value && DateTime.formatIso(value);
  return [
    `${scheme ? `${scheme}://` : ""}${fields.domain}${WANTS}`,
    Address.checksum(address),
    "",
    ...(statement == null ? [] : [statement]),
    "",
    `URI: ${fields.uri}`,
    "Version: 1",
    `Chain ID: ${fields.chainId}`,
    `Nonce: ${fields.nonce}`,
    `Issued At: ${DateTime.formatIso(issuedAt)}`,
    ...line("Expiration Time", time(expirationTime)),
    ...line("Not Before", time(notBefore)),
    ...line("Request ID", requestId),
    ...(resources ? ["Resources:", ...resources.map((uri) => `- ${uri}`)] : []),
  ].join("\n");
};

// The fields that are written as they are given, in two lists: a message always has the first.
const REQUIRED = ["domain", "uri", "nonce"] as const;
const OPTIONAL = ["scheme", "statement", "requestId"] as const;
const TIMES = ["issuedAt", "expirationTime", "notBefore"] as const;

/** Whether a value is a text of one line: a line break in it would write another line. */
const isLine = (value: unknown) => typeof value === "string" && !value.includes("\n");

/**
 * The account a message is for, once each field is what its type says. What a page reads of an
 * answer is `any`: a nonce that never came would be written as the nonce `undefined`, which is
 * nine letters, and signed.
 */
const given = (fields: Fields): Result.Result<Address.Address, SiweMalformed> => {
  for (const field of [...REQUIRED, ...OPTIONAL.filter((name) => fields[name] != null)]) {
    if (!isLine(fields[field])) return wrong(field, fields[field]);
  }
  for (const field of TIMES) {
    const time: unknown = fields[field];
    if (time != null && !DateTime.isDateTime(time)) {
      return wrong(field, time, "given as a DateTime of Effect");
    }
  }
  const { address, chainId, domain, resources, scheme } = fields;
  if (typeof chainId !== "number") return wrong("chainId", chainId);
  if (resources != null) {
    if (!Array.isArray(resources)) return wrong("resources", resources);
    const at = resources.findIndex((resource) => !isLine(resource));
    if (at !== -1) return wrong("resources", resources[at]);
  }
  if (typeof address !== "string") return wrong("address", address);
  // Read back, `https://app.example.com` would be a scheme and a domain: it is a common slip.
  return checked("domain", Grammar.isAuthority, domain).pipe(
    Result.andThen(scheme == null ? Result.void : checked("scheme", Grammar.isScheme, scheme)),
    Result.andThen(readAddress(address)),
  );
};

/** An empty response where the page expected the fields of a sign-in. */
export const missingFields = () =>
  new SiweMalformed({ field: "message", message: "The fields of the sign-in message are missing" });

/**
 * Makes a sign-in message of its fields. The address is written with its
 * EIP-55 checksum, and `issuedAt` is the time of the `Clock` when it is left out.
 *
 * What it gives reads as those fields: it fails on anything EIP-4361 does not
 * write, such as a statement of two lines, before anyone is asked to sign it.
 */
export const make: (fields: Fields) => Effect.Effect<Message, SiweMalformed> = Effect.fnUntraced(
  function* (fields) {
    if (fields == null) return yield* missingFields();
    const address = yield* Effect.fromResult(given(fields));
    return yield* parse(write(fields, address, fields.issuedAt ?? (yield* DateTime.now)));
  },
);
