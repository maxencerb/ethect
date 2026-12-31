import { Context, Data, Effect, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpServerRequest, HttpServerResponse } from "effect/http";
import { Address, Erc20, Fn, type Hex, Quantity } from "@ethect/core";
import { EntryPoint } from "@ethect/core/erc4337";
import { Account, FACTORY, USDC, Vault, VAULT } from "../contracts.ts";
import { Store } from "./Store.ts";

/** The service that sends operations and pays for them, and what the app gives. */
export class Gas extends Context.Service<
  Gas,
  {
    /** Its URL, with your key in it: it stays on the server. */
    readonly url: string | Redacted.Redacted<string>;
    /** What it asks to pay in the name of the app, such as `{ sponsorshipPolicyId: "sp_…" }`. */
    readonly policy: { readonly [name: string]: string };
    readonly chainId: number;
    /** How many operations the app pays a day, for each account. */
    readonly perDay: number;
    /** The most that one of them may cost, in wei. */
    readonly most: bigint;
    /** The most that all of them may cost a day, for everybody together. */
    readonly inAll: bigint;
  }
>()("gasless/Gas") {}

/** What the app does not pay for, in words. */
class Refused extends Data.TaggedError("Refused")<{
  readonly message: string;
  readonly code?: number;
}> {}

const Asked = Schema.Struct({
  id: Schema.Union([Schema.Number, Schema.String]),
  method: Schema.String,
  params: Schema.Array(Schema.Unknown),
});
const Operation = Schema.Struct({
  sender: Address.wireSchema,
  nonce: Schema.String,
  /** What makes the account, in its first operation: a contract, and what it is told. */
  initCode: Schema.String,
  callData: Schema.String,
});
/** The gas of an operation, and its price: the page chooses them. */
const Priced = Schema.Struct({
  callGasLimit: Quantity.schema,
  verificationGasLimit: Quantity.schema,
  preVerificationGas: Quantity.schema,
  maxFeePerGas: Quantity.schema,
});
/** The answer of a service that signs at the first question, and is asked no second one. */
const Final = Schema.fromJsonString(
  Schema.Struct({ result: Schema.Struct({ isFinal: Schema.Literal(true) }) }),
);
const isFinal = (text: string) => Option.isSome(Schema.decodeUnknownOption(Final)(text));
const PaidInToken = Schema.Struct({ token: Address.wireSchema });

// What a page may ask with an operation, and without one.
const operations = new Set([
  "eth_estimateUserOperationGas",
  "eth_sendUserOperation",
  "pm_getPaymasterStubData",
  "pm_getPaymasterData",
]);
const questions = new Set([
  "eth_chainId",
  "eth_getUserOperationReceipt",
  "eth_getUserOperationByHash",
  "pimlico_getUserOperationStatus",
  "pimlico_getUserOperationGasPrice",
  "rundler_getUserOperationGasPrice",
  "pimlico_getTokenQuotes",
]);

const isSame = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The calls an account makes in an operation: one, or a list. */
const callsOf = (data: Hex.Hex) =>
  Effect.map(Fn.decodeCall([Account.execute, Account.executeBatch], data), (call) => {
    if (call.name === "executeBatch") return call.args[0];
    const [target, value, data] = call.args;
    return [{ target, value, data }];
  });

/** What the app pays for: what its page does, and nothing else a passkey can sign. */
const isOurs =
  (account: Address.Address) => (call: { target: string; value: bigint; data: Hex.Hex }) =>
    Effect.gen(function* () {
      if (call.value !== 0n) return false;
      if (isSame(call.target, USDC)) {
        const { name, args } = yield* Fn.decodeCall([Erc20.approve, Erc20.transfer], call.data);
        // A transfer goes to whom the person says: "Send" is a button of the page.
        return name === "transfer" || isSame(args[0], VAULT);
      }
      if (isSame(call.target, VAULT)) {
        yield* Fn.decodeCall([Vault.deposit, Vault.withdraw, Vault.redeem], call.data);
        return true;
      }
      yield* Fn.decodeCall([Account.addOwnerPublicKey], call.data);
      return isSame(call.target, account);
    }).pipe(Effect.catchTag("AbiError", () => Effect.succeed(false)));

/** The most an operation can cost: what the entry point holds of who pays, before it runs. */
const costOf = (operation: unknown) =>
  Effect.map(
    Schema.decodeUnknownEffect(Priced)(operation),
    ({ callGasLimit, verificationGasLimit, preVerificationGas, maxFeePerGas }) =>
      (callGasLimit + 3n * verificationGasLimit + preVerificationGas) * maxFeePerGas,
  );

/**
 * The gas service, as the page is given it: the key is added here, and what the app pays for is
 * decided here. A page can say anything.
 */
export const gas = Effect.gen(function* () {
  const { url, policy, chainId, perDay, most, inAll } = yield* Gas;
  const store = yield* Store;
  const { id, method, params: asked } = yield* HttpServerRequest.schemaBodyJson(Asked);

  const ask = (params: ReadonlyArray<unknown>) =>
    HttpClientRequest.post(typeof url === "string" ? url : Redacted.value(url)).pipe(
      HttpClientRequest.bodyJsonUnsafe({ jsonrpc: "2.0", id, method, params }),
      HttpClient.execute,
      Effect.flatMap(({ status, text }) => Effect.map(text, (text) => ({ status, text }))),
      Effect.timeout("30 seconds"),
      // The URL holds the key: what failed is not said to the page, and no trace has it.
      Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      Effect.catch(() => Effect.succeed({ status: 502, text: "{}" })),
    );

  const answer = Effect.gen(function* () {
    if (questions.has(method)) return yield* ask(asked);
    if (!operations.has(method)) {
      return yield* new Refused({ code: -32601, message: `Not served: ${method}` });
    }
    const operation = yield* Schema.decodeUnknownEffect(Operation)(asked[0]);
    const { sender, nonce, initCode, callData } = operation;
    if (!(yield* store.isAccount(sender))) {
      return yield* new Refused({ message: "This account was not made here" });
    }
    const entryPoint = EntryPoint.v06.address;
    // Sent as it is: who pays was settled before, by a signature over these very calls.
    if (!method.startsWith("pm_")) return yield* ask([asked[0], entryPoint]);

    const terms = (context: object) => [asked[0], entryPoint, `0x${chainId.toString(16)}`, context];
    // The person pays, in a token: they may do what they like.
    const paidIn = Schema.decodeUnknownOption(PaidInToken)(asked[3]);
    if (paidIn._tag === "Some" && isSame(paidIn.value.token, USDC)) {
      return yield* ask(terms({ token: USDC }));
    }

    const calls = yield* callsOf(callData as Hex.Hex);
    const ours = yield* Effect.forEach(calls, isOurs(sender));
    const isOurFactory = initCode === "0x" || isSame(initCode.slice(0, 42), FACTORY);
    if (!isOurFactory || ours.includes(false)) {
      return yield* new Refused({ message: "The app does not pay for this" });
    }
    const count = (cost: bigint) =>
      Effect.gen(function* () {
        if (yield* store.pay({ account: sender, nonce, cost }, { perDay, inAll })) return;
        const message = `The app pays for ${perDay} operations a day, while its budget lasts`;
        return yield* new Refused({ message });
      });
    // The estimate is free. The signature that follows it is what costs.
    if (method === "pm_getPaymasterData") {
      const cost = yield* costOf(asked[0]);
      if (cost > most) {
        return yield* new Refused({ message: "The gas costs more than the app pays for" });
      }
      yield* count(cost);
    }
    const said = yield* ask(terms(policy));
    // Signed already, before the gas is known: it counts as the dearest, and the policy of the
    // service is what bounds it.
    if (method === "pm_getPaymasterStubData" && isFinal(said.text)) yield* count(most);
    return said;
  }).pipe(
    Effect.catchTags({
      AbiError: () => new Refused({ message: "The app does not pay for this" }),
      SchemaError: () => new Refused({ message: "This is no operation" }),
    }),
  );

  return yield* answer.pipe(
    Effect.map(({ status, text }) =>
      HttpServerResponse.text(text, { status, contentType: "application/json" }),
    ),
    // -32501: "rejected by the paymaster", as bundlers say it (ERC-7769).
    Effect.catchTag("Refused", ({ code = -32501, message }) =>
      HttpServerResponse.json({ jsonrpc: "2.0", id, error: { code, message } }),
    ),
  );
}).pipe(Effect.catchTag("SchemaError", () => HttpServerResponse.json({}, { status: 400 })));
