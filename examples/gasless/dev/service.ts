import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { Clock, Effect, Schema } from "effect";
import { Abi, Address, Hex, Signer } from "@ethect/core";
import { Bundler } from "@ethect/core/erc4337";
import { UserOperation } from "@ethect/core/rpc";
import { TestBundler } from "@ethect/core/testing";
import { PAYMASTER, PaymasterSigner } from "../contracts/deploy.ts";
import { USDC } from "../src/contracts.ts";

/** What an ether costs here, in units of USDC. */
const RATE = 3_000_000_000n;

/** No token: the service pays. */
const NOBODY = Address.makeUnsafe(`0x${"0".repeat(40)}`);

const Contract = Abi.parse([
  "struct UserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; uint256 callGasLimit; uint256 verificationGasLimit; uint256 preVerificationGas; uint256 maxFeePerGas; uint256 maxPriorityFeePerGas; bytes paymasterAndData; bytes signature; }",
  "function hashOf(UserOperation operation, bytes terms) view returns (bytes32)",
]);

const Asked = Schema.Struct({
  id: Schema.Unknown,
  method: Schema.String,
  params: Schema.optionalKey(Schema.Array(Schema.Unknown)),
});
const Context = Schema.Struct({ token: Schema.optionalKey(Address.wireSchema) });

/** Who pays for an operation: the service, or its account when the page asked for a token. */
const sponsored = (params: ReadonlyArray<unknown>, isSigned: boolean) =>
  Effect.gen(function* () {
    const [asked, , , context] = params;
    const { token } = yield* Schema.decodeUnknownEffect(Context)(context ?? {});
    const validUntil = Math.floor((yield* Clock.currentTimeMillis) / 1000) + 600;
    const terms = yield* Abi.encode(
      [Abi.uint48, Abi.address, Abi.uint256],
      [validUntil, token ?? NOBODY, token ? RATE : 0n],
    );
    // A signature that is not one has the length of the real one: it is for the estimate.
    if (!isSigned) return Hex.concat([PAYMASTER, terms, `0x${"ff".repeat(65)}`]);
    const operation = yield* Schema.decodeUnknownEffect(UserOperation.v06Schema)({
      ...(asked as object),
      signature: "0x",
    });
    const hash = yield* Contract(PAYMASTER).hashOf(operation, terms);
    const signature = yield* Signer.signMessage({ raw: hash }).pipe(
      Effect.provide(PaymasterSigner),
    );
    return Hex.concat([PAYMASTER, terms, signature]);
  });

const answer = (method: string, params: ReadonlyArray<unknown>, isFinal: boolean) =>
  Effect.gen(function* () {
    switch (method) {
      case "pm_getPaymasterStubData":
        return { paymasterAndData: yield* sponsored(params, isFinal), isFinal };
      case "pm_getPaymasterData":
        return { paymasterAndData: yield* sponsored(params, true) };
      case "pimlico_getTokenQuotes": {
        const quote = {
          paymaster: PAYMASTER,
          token: USDC,
          postOpGas: `0x${(60_000).toString(16)}`,
          exchangeRate: `0x${RATE.toString(16)}`,
        };
        return { quotes: [quote] };
      }
      default: {
        const { transport } = yield* Bundler.Bundler;
        return yield* transport.request(method, params);
      }
    }
  });

const body = async (request: IncomingMessage) => {
  let text = "";
  for await (const chunk of request) text += chunk;
  return JSON.parse(text) as unknown;
};

/**
 * A gas service on this machine, in place of the one you buy: it sends operations, and pays for them
 * or takes USDC for it. Gives its URL, and is closed with the scope. `isFinal`: it signs at the first
 * question, before the gas is known, as some services do.
 *
 * Until the library has one that a page can reach: `TestBundler` is a layer, and it pays for nothing.
 */
export const service = Effect.fnUntraced(function* ({ isFinal }: { readonly isFinal: boolean }) {
  const context = yield* Effect.context<Effect.Services<ReturnType<typeof answer>>>();
  const respond = (asked: unknown) =>
    Effect.gen(function* () {
      const { id, method, params = [] } = yield* Schema.decodeUnknownEffect(Asked)(asked);
      return yield* Effect.match(answer(method, params, isFinal), {
        onSuccess: (result) => ({ jsonrpc: "2.0", id, result }),
        onFailure: (error) => ({
          jsonrpc: "2.0",
          id,
          error:
            error._tag === "RpcError"
              ? { code: error.code, message: error.message, data: error.data }
              : { code: -32603, message: error.message },
        }),
      });
    }).pipe(Effect.provideContext(context), Effect.runPromise);
  const server = yield* Effect.acquireRelease(
    Effect.promise(async () => {
      const server = createServer(async (request, response) => {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(await respond(await body(request))));
      });
      await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
      return server;
    }),
    (server) =>
      Effect.sync(() => {
        server.closeAllConnections();
        server.close();
      }),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, Effect.provide(TestBundler.layer()));
