/**
 * An avatar that is an NFT (ENSIP-12): `eip155:1/erc721:0x…/123`. The token's
 * URI is read from its contract, and its metadata says where the image is.
 */
import { Effect, Option, Predicate, Result } from "effect";
import * as Base64 from "effect/encoding/Base64";
import * as Abi from "../../abi/Abi.ts";
import * as Fn from "../../contract/Fn.ts";
import { word } from "../../internal/integer.ts";
import type { _ } from "../../internal/names.ts";
import { readChainId } from "../../internal/readChainId.ts";
import * as Address from "../../primitives/Address.ts";
import { type Http, jsonOf, MAX_URL, send } from "../../internal/http.ts";
import type { Resolving } from "../resolving.ts";
import { imageAt, type Located, locate } from "./uri.ts";

/** ERC-721: where the metadata of a token is. */
const tokenURI = Fn.view<[tokenId: _]>()("tokenURI", {
  inputs: [Abi.uint256],
  outputs: Abi.string,
});

/** ERC-1155: the same, as a template that holds `{id}`. */
const uri = Fn.view<[id: _]>()("uri", { inputs: [Abi.uint256], outputs: Abi.string });

const standards = { erc721: tokenURI, erc1155: uri };

/** A token an avatar record names. */
interface Nft {
  readonly chainId: number;
  readonly standard: keyof typeof standards;
  readonly contract: Address.Address;
  readonly tokenId: bigint;
}

const isStandard = (name: string): name is keyof typeof standards => Object.hasOwn(standards, name); // `in` finds what every object has too

/**
 * `eip155:<chain>/<erc721|erc1155>:<contract>/<token>` (CAIP-22 and CAIP-29), or the same as a
 * `did:nft:`.
 */
const parse = (record: string): Option.Option<Nft> => {
  const caip = record.startsWith("did:nft:")
    ? record.replace("did:nft:", "").replaceAll("_", "/")
    : record;
  const [reference = "", asset = "", tokenId = ""] = caip.split("/");
  const [namespace = "", chainId = ""] = reference.split(":");
  const [standard = "", contract = ""] = asset.split(":");
  const erc = standard.toLowerCase();
  if (namespace.toLowerCase() !== "eip155" || !isStandard(erc) || !/^\d+$/.test(tokenId)) {
    return Option.none();
  }
  const address = Address.makeResult(contract);
  return Result.isFailure(address)
    ? Option.none()
    : Option.map(readChainId(chainId), (chainId) => ({
        chainId,
        standard: erc,
        contract: address.success,
        tokenId: BigInt(tokenId),
      }));
};

/**
 * The URI of the metadata, or of the image it names, with the token in place
 * of every `{id}`. ERC-1155 writes it as 64 hex digits, ERC-721 as the number.
 *
 * What is longer than any URL stays as it is: a contract could have an image written sixteen times
 * as long as what it answered.
 */
const withId = (template: string, { standard, tokenId }: Nft): string =>
  template.length > MAX_URL
    ? template
    : template.replaceAll(/(?:0x)?{id}/g, standard === "erc1155" ? word(tokenId) : `${tokenId}`);

/** The image a token's metadata names: `image`, `image_url` or `image_data`. */
const imageOf = (metadata: unknown): Option.Option<string> =>
  Option.fromNullishOr(
    ["image", "image_url", "image_data"]
      .map((key) => (Predicate.hasProperty(metadata, key) ? metadata[key] : undefined))
      .find((value): value is string => typeof value === "string" && value !== ""),
  );

/** The metadata at a URI: the JSON it holds, or the JSON a server answers with. */
const metadataOf = (
  http: Http,
  { uri: location, inline, encoded }: Located,
  nft: Nft,
): Effect.Effect<unknown, unknown> => {
  if (!inline) {
    // an Arweave gateway answers with a redirect: followed, unless the hosts are named
    const redirect = http.hosts === undefined ? { redirect: "follow" as const } : {};
    return send(http, withId(location, nft), redirect).pipe(
      Effect.filterOrFail(({ status }) => status >= 200 && status < 300),
      Effect.map(({ body }) => jsonOf(body)),
    );
  }
  const json = "data:application/json;base64,";
  if (encoded && location.includes(json)) {
    return Effect.fromResult(
      Result.map(Base64.decodeString(location.replace(json, "").replace(/\s/g, "")), jsonOf),
    );
  }
  return location.startsWith("{") ? Effect.succeed(jsonOf(location)) : Effect.fail(undefined);
};

/**
 * The image of the token a record names. It fails, with nothing, at any step
 * that does not give the next: a record that names no token, a token of
 * another chain than the one the names are read on, a contract that does not
 * answer, metadata that cannot be had or names no image.
 */
export const image: (ens: Resolving, http: Http, record: string) => Effect.Effect<string, unknown> =
  Effect.fnUntraced(function* (ens, http, record) {
    const nft = yield* Effect.fromOption(parse(record));
    if (nft.chainId !== (yield* ens.chainId)) return yield* Effect.fail(undefined);
    const tokenUri = yield* ens.read({
      to: nft.contract,
      data: standards[nft.standard](nft.tokenId),
    });
    const metadataAt = yield* Effect.fromOption(locate(tokenUri, ens.gateways));
    const named = imageOf(yield* metadataOf(http, metadataAt, nft));
    return yield* Effect.fromOption(
      Option.flatMap(named, (uri) => imageAt(withId(uri, nft), ens.gateways)),
    );
  });
