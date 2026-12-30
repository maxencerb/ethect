import { Effect, Layer } from "effect";
import type { HttpClient } from "effect/http";
import { encodeErrorResult, encodeFunctionResult, parseAbi } from "viem";
import { type Address, Call, type Hex, type Revert, Transport } from "../../src/index.ts";
import { unknown } from "../../src/contract/internal/revert.ts";
import { Ens } from "../../src/ens.ts";
import * as FakeHttp from "./fakeHttp.ts";

/** The Universal Resolver of these tests: an address nothing is deployed at. */
export const UNIVERSAL = "0x00000000000000000000000000000000000000e5" as Address.Address;

/** The resolver the Universal Resolver says it asked. */
const RESOLVER = "0x00000000000000000000000000000000000000f1";

/** The Universal Resolver as viem's `parseAbi` reads it, to write what it answers. */
export const universal = parseAbi([
  "function resolveWithGateways(bytes name, bytes data, string[] gateways) view returns (bytes, address)",
  "function reverseWithGateways(bytes reverseName, uint256 coinType, string[] gateways) view returns (string, address, address)",
  "error ResolverNotFound(bytes name)",
  "error ResolverNotContract(bytes name, address resolver)",
  "error UnsupportedResolverProfile(bytes4 selector)",
  "error ReverseAddressMismatch(string primary, bytes primaryAddress)",
  "error ResolverError(bytes errorData)",
  "error HttpError(uint16 status, string message)",
  "error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)",
  "error Error(string message)",
  "error Panic(uint256 code)",
]);

type Answer = Hex.Hex | Effect.Effect<Hex.Hex, Revert.Unknown | Transport.Error>;

/** What `resolveWithGateways` returns when the resolver answered `result`. */
export const resolved = (result: Hex.Hex): Hex.Hex =>
  encodeFunctionResult({
    abi: universal,
    functionName: "resolveWithGateways",
    result: [result, RESOLVER],
  });

/** What `reverseWithGateways` returns for a primary name. */
export const reversed = (name: string): Hex.Hex =>
  encodeFunctionResult({
    abi: universal,
    functionName: "reverseWithGateways",
    result: [name, RESOLVER, RESOLVER],
  });

/** A read that reverts with one of the errors above. */
export const reverting = (error: Parameters<typeof encodeErrorResult<typeof universal>>[0]) =>
  Effect.fail(unknown(encodeErrorResult(error)));

/**
 * The names over a reader and servers that a test writes. The node itself is
 * asked nothing but its chain id: any other request fails the test.
 */
export const make = (options: {
  /** What the reader answers each read with. */
  readonly answer: (request: Call.Request, index: number) => Answer;
  /** The client the gateways and the metadata are asked with: a scripted one, or any other. */
  readonly http?: { readonly layer: Layer.Layer<HttpClient.HttpClient> };
  readonly chainId?: number;
  readonly gateways?: { readonly ipfs?: string; readonly arweave?: string };
  readonly hosts?: ReadonlyArray<string>;
  /** What the reader of the names is made of, when it is not `answer` alone. */
  readonly over?: (reader: Layer.Layer<Call.Reader>) => Layer.Layer<Call.Reader>;
}) => {
  const requests: Array<Call.Request> = [];
  const reader: Call.How = {
    call: (request) =>
      Effect.suspend(() => {
        requests.push(request);
        const answered = options.answer(request, requests.length - 1);
        return typeof answered === "string" ? Effect.succeed(answered) : answered;
      }),
  };
  const asked: Array<string> = [];
  const node = Layer.succeed(Transport.Transport)(
    Transport.Transport.of({
      request: (method) => {
        asked.push(method);
        return method === "eth_chainId"
          ? Effect.succeed(`0x${(options.chainId ?? 1).toString(16)}`)
          : Effect.die(`the node was asked ${method}: the reads of a lookup go to the reader`);
      },
    }),
  );
  const { gateways, hosts, over = (below) => below } = options;
  return {
    /** Every read the reader was given, in order. */
    requests: requests as ReadonlyArray<Call.Request>,
    /** The methods the node itself was asked. */
    asked: asked as ReadonlyArray<string>,
    layer: Ens.layer({
      resolver: UNIVERSAL,
      ...(gateways && { gateways }),
      ...(hosts && { hosts }),
    }).pipe(
      Layer.provide(node),
      Layer.provide((options.http ?? FakeHttp.none).layer),
      Layer.provide(over(Call.reader(reader))),
    ),
  };
};
