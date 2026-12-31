/**
 * Where an avatar is: the URI of a record or of an NFT's metadata, turned into
 * something a page can load. After viem's `resolveAvatarUri`.
 */
import { Option } from "effect";
import * as Base64 from "effect/encoding/Base64";

/** Where content on IPFS and Arweave is loaded from, when the program says so. */
export interface Gateways {
  readonly ipfs?: string | undefined;
  readonly arweave?: string | undefined;
}

const IPFS = "https://ipfs.io";
const ARWEAVE = "https://arweave.net";

/** The parts of a URI that may name content on IPFS, IPNS or Arweave, behind a scheme or a gateway. */
const NETWORK =
  /(?<protocol>https?:\/\/[^/]*|ipfs:\/|ipns:\/|ar:\/)?(?<root>\/)?(?<subpath>ipfs\/|ipns\/)?(?<target>[\w\-.]+)(?<subtarget>\/.*)?/;

/** An IPFS content identifier written alone, with no scheme. */
const IPFS_HASH =
  /^(Qm[1-9A-HJ-NP-Za-km-z]{44,}|b[A-Za-z2-7]{58,}|B[A-Z2-7]{58,}|z[1-9A-HJ-NP-Za-km-z]{48,}|F[0-9A-F]{50,})(\/(?<target>[\w\-.]+))?(?<subtarget>\/.*)?$/;

const BASE64_DATA = /^data:([a-zA-Z\-/+]*);base64,([^"].*)/;

/** The head of a `data:` URI, up to its comma. */
const DATA_HEAD = /^data:([a-zA-Z\-/+]*)?(;[a-zA-Z0-9].*?)?(,)/;

const HTTP = /^https?:\/\//;

/** What a page can show as an image, wherever it is itself (ENSIP-12). */
const IMAGE = /^(?:https:\/\/|data:image\/)/;

/** A gateway as it was given, without a slash at its end. */
const gatewayOf = (custom: string | undefined, standard: string): string =>
  custom ? custom.replace(/\/$/, "") : standard;

/** A URI resolved: what to load, and whether that is the content itself. */
export interface Located {
  readonly uri: string;
  /** The content is in the URI: a `data:` URI, or JSON written out. */
  readonly inline: boolean;
  /** It is a base64 `data:` URI. */
  readonly encoded: boolean;
}

/**
 * Where an image is: what {@link locate} gives, when that is an `https` URL or a `data:` URI of an
 * image. An `http` URL is one only on a gateway of the program, such as a node of IPFS on the same
 * machine: written in a record, it could name any device on the network of who looks at it.
 */
export const imageAt = (uri: string, gateways: Gateways): Option.Option<string> =>
  Option.filter(
    Option.map(locate(uri, gateways), (located) => located.uri),
    (location) => IMAGE.test(location) || (HTTP.test(location) && location !== uri),
  );

/**
 * Where a URI points. An `http` or `https` URL is itself: whoever wrote it chose a host that has
 * the file. When the program gives a gateway of its own, a URL that names the same content on
 * another goes through it. `ipfs://`, `ipns://` and a bare content identifier go through the IPFS
 * gateway, `ar://` through the Arweave gateway. A `data:` URI is itself, and so is SVG or JSON
 * written out. Anything else points nowhere.
 */
export const locate = (uri: string, gateways: Gateways): Option.Option<Located> => {
  if (BASE64_DATA.test(uri)) return Option.some({ uri, inline: true, encoded: true });
  const remote = (to: string) => Option.some({ uri: to, inline: false, encoded: false });
  const arweave = gatewayOf(gateways.arweave, ARWEAVE);
  const { protocol, subpath, target, subtarget = "" } = NETWORK.exec(uri)?.groups ?? {};
  const ipns = protocol === "ipns:/" || subpath === "ipns/";
  const ipfs = protocol === "ipfs:/" || subpath === "ipfs/" || IPFS_HASH.test(uri);
  if (HTTP.test(uri) && !(gateways.ipfs && (ipns || ipfs))) {
    // at the start alone: elsewhere in a URL, it would tell another host what the gateway is
    return remote(uri.startsWith(`${ARWEAVE}/`) ? arweave + uri.slice(ARWEAVE.length) : uri);
  }
  if ((ipns || ipfs) && target) {
    return remote(
      `${gatewayOf(gateways.ipfs, IPFS)}/${ipns ? "ipns" : "ipfs"}/${target}${subtarget}`,
    );
  }
  if (protocol === "ar:/" && target) return remote(`${arweave}/${target}${subtarget}`);
  const body = uri.replace(DATA_HEAD, "");
  // SVG written out becomes a data URI an image can load
  const content = body.startsWith("<svg")
    ? `data:image/svg+xml;base64,${Base64.encode(body)}`
    : body;
  return content.startsWith("data:") || content.startsWith("{")
    ? Option.some({ uri: content, inline: true, encoded: false })
    : Option.none();
};
