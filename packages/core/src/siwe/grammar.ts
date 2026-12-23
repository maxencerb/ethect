/**
 * What each part of a sign-in message is made of: the rules of RFC 3986 that
 * the ABNF of EIP-4361 refers to, and the date and time of RFC 3339.
 *
 * Each expression reads a character one way only, so that a text of any length
 * is read in one pass, whatever it holds.
 */
import { DateTime, Option } from "effect";

// RFC 3986, as sources to build on.
const UNRESERVED = "A-Za-z0-9\\-._~";
const SUB_DELIMS = "!$&'()*+,;=";
const ESCAPE = "%[0-9A-Fa-f]{2}";
/** `reg-name`, which an IPv4 address is one of. */
const NAME = `(?:[${UNRESERVED}${SUB_DELIMS}]|${ESCAPE})`;
const USER_INFO = `(?:[${UNRESERVED}${SUB_DELIMS}:]|${ESCAPE})*@`;
/** What is between brackets is looked at by {@link isIpLiteral}. */
const IP_LITERAL = `\\[([^\\]]*)\\]`;
const PORT = "(?::[0-9]*)?";
const PCHAR = `[${UNRESERVED}${SUB_DELIMS}:@]|${ESCAPE}`;
const SCHEME = "[A-Za-z][A-Za-z0-9+\\-.]*";

const whole = (source: string) => new RegExp(`^(?:${source})$`);

const AUTHORITY = whole(`(?:${USER_INFO})?(?:${IP_LITERAL}|${NAME}+)${PORT}`);
// The host of a URI can be empty (`file:///tmp`). Without `//`, the path cannot start with it.
const URI = whole(
  `${SCHEME}:(?://(?:${USER_INFO})?(?:${IP_LITERAL}|${NAME}*)${PORT}(?:/(?:${PCHAR}|/)*)?` +
    `|(?!//)(?:${PCHAR}|/)*)(?:\\?(?:${PCHAR}|[/?])*)?(?:#(?:${PCHAR}|[/?])*)?`,
);
const FUTURE = whole(`[vV][0-9A-Fa-f]+\\.[${UNRESERVED}${SUB_DELIMS}:]+`);
const OCTET = "(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])";
const IPV4 = whole(`${OCTET}(?:\\.${OCTET}){3}`);
const GROUP = whole("[0-9A-Fa-f]{1,4}");

/** An IPv6 address: eight groups, or fewer around one `::`. The last two can be written as an IPv4 address. */
const isIpv6 = (text: string): boolean => {
  const sides = text.split("::");
  const groups = sides.flatMap((side) => (side === "" ? [] : side.split(":")));
  const last = groups.at(-1);
  const dotted = last !== undefined && text.endsWith(last) && IPV4.test(last);
  if (!(dotted ? groups.slice(0, -1) : groups).every((group) => GROUP.test(group))) return false;
  const count = groups.length + (dotted ? 1 : 0);
  return sides.length === 1 ? count === 8 : sides.length === 2 && count < 8;
};

/** What is between the brackets of a host. */
const isIpLiteral = (text: string): boolean => isIpv6(text) || FUTURE.test(text);

/** Whether `rule` reads the whole text, and what it has between brackets is an address. */
const reads = (rule: RegExp) => (text: string) => {
  const read = rule.exec(text);
  return read !== null && (read[1] === undefined || isIpLiteral(read[1]));
};

/** A host, with a port or without, and never an empty one: `app.example.com`, `localhost:3000`, `[::1]:3000`. */
export const isAuthority = reads(AUTHORITY);

/** An absolute URI: `https://example.com/login`, `did:key:z6Mk…`, `urn:recap:…`. */
export const isUri = reads(URI);

const isMatch = (rule: RegExp) => (text: string) => rule.test(text);

export const isScheme = isMatch(whole(SCHEME));
/** The letters, digits, spaces and punctuation a URL is written with: ASCII, and no line break. */
export const isStatement = isMatch(whole(`[${UNRESERVED}${SUB_DELIMS}:/?#[\\]@ ]*`));
export const isNonce = isMatch(/^[A-Za-z0-9]{8,}$/);
export const isRequestId = isMatch(whole(`(?:${PCHAR})*`));

/** A chain id: digits, up to the largest integer a number holds exactly. */
export const readChainId = (text: string): Option.Option<number> =>
  /^[0-9]+$/.test(text) && Number(text) <= Number.MAX_SAFE_INTEGER
    ? Option.some(Number(text))
    : Option.none();

const DATE_TIME =
  /^([0-9]{4}-[0-9]{2}-[0-9]{2})[Tt]((?:[01][0-9]|2[0-3]):[0-5][0-9]):([0-5][0-9])(\.[0-9]+)?(?:[Zz]|([+-])([01][0-9]|2[0-3]):([0-5][0-9]))$/;

/**
 * A date and time of RFC 3339, to the millisecond. A day the calendar does not
 * have is none: `Date` reads February 30th as a day of March. So is a leap
 * second, the 60th, which no JavaScript clock has.
 */
export const readDateTime = (text: string): Option.Option<DateTime.Utc> => {
  const [, day, minute, seconds, fraction = "", sign, hours = "0", minutes = "0"] =
    DATE_TIME.exec(text) ?? [];
  const start = Date.parse(`${day}T${minute}:00Z`);
  if (Number.isNaN(start) || !new Date(start).toISOString().startsWith(day!)) return Option.none();
  const milliseconds = Number(seconds) * 1000 + Number(fraction.slice(1, 4).padEnd(3, "0"));
  const offset = (Number(hours) * 60 + Number(minutes)) * 60_000;
  return Option.some(DateTime.makeUnsafe(start + milliseconds + (sign === "-" ? offset : -offset)));
};
