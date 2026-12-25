/** What signs and sends for the wallet of a test, and the node of its chains. */
import { Effect, Layer } from "effect";
import * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import { base, mainnet } from "@ethect/core/chains";
import { RpcError } from "@ethect/core/RpcError";
import { alice } from "./phone.ts";

type SenderService = Signer.Sender["Service"];
type SignerService = Signer.Signer["Service"];
export type Submission = Parameters<SenderService["submit"]>[0];

const hashOf = (digit: string) => `0x${digit.repeat(64)}` as never;

/** A hash made of one digit. */
export const hash = hashOf;

/** A receipt as a node gives it. */
export const receipt = (transactionHash: string, status = "0x1") => ({
  transactionHash,
  status,
  transactionIndex: "0x0",
  blockHash: hashOf("b"),
  blockNumber: "0x10",
  from: alice,
  to: alice,
  cumulativeGasUsed: "0x5208",
  gasUsed: "0x5208",
  logs: [
    {
      address: alice,
      topics: [hashOf("a")],
      data: "0x",
      blockHash: hashOf("b"),
      blockNumber: "0x10",
      transactionHash,
      transactionIndex: "0x0",
      logIndex: "0x0",
      removed: false,
    },
  ],
  logsBloom: `0x${"00".repeat(256)}`,
});

/** The block that such a receipt names. */
export const block = {
  hash: hashOf("b"),
  parentHash: hashOf("a"),
  sha3Uncles: hashOf("0"),
  miner: alice,
  stateRoot: hashOf("0"),
  transactionsRoot: hashOf("0"),
  receiptsRoot: hashOf("0"),
  logsBloom: `0x${"00".repeat(256)}`,
  number: "0x10",
  gasLimit: "0x1c9c380",
  gasUsed: "0x5208",
  timestamp: "0x1",
  extraData: "0x",
  size: "0x1",
  uncles: [],
  transactions: [],
};

/** A signer whose answers a test writes, over nodes whose answers it writes too. */
export const scripted = (script: {
  readonly submit?: (request: Submission) => ReturnType<SenderService["submit"]>;
  readonly atomic?: Signer.Capabilities["atomic"];
  readonly capabilities?: SenderService["capabilities"];
  readonly status?: SenderService["status"];
  readonly signTransaction?: SenderService["signTransaction"];
  readonly picksFees?: SenderService["picksFees"];
  readonly signMessage?: SignerService["signMessage"];
  readonly signTypedData?: SignerService["signTypedData"];
  /** What the node of a chain answers. */
  readonly node?: (method: string, params: readonly [string], chainId: number) => unknown;
}) => {
  const submitted: Array<Submission> = [];
  const nobody = Effect.fail(
    new Signer.Error({ reason: { _tag: "Unknown" }, message: "not scripted" }),
  );
  const sender: SenderService = {
    accounts: Effect.succeed([alice]),
    capabilities:
      script.capabilities ??
      (() =>
        Effect.succeed({ atomic: script.atomic ?? "unsupported", unattended: false, all: {} })),
    submit: (request) =>
      Effect.suspend(() => {
        submitted.push(request);
        return script.submit?.(request) ?? nobody;
      }),
    replace: () => nobody,
    status: script.status ?? (() => nobody),
    signTransaction: script.signTransaction ?? (() => nobody),
    ...(script.picksFees && { picksFees: script.picksFees }),
  };
  const nodeOf = (chainId: number) =>
    Transport.fromLayer(
      Layer.succeed(Transport.Transport)({
        request: (method, params) =>
          Effect.suspend(() => {
            if (method === "eth_chainId") return Effect.succeed(`0x${chainId.toString(16)}`);
            const answer = script.node?.(method, params as readonly [string], chainId);
            return answer instanceof RpcError ? Effect.fail(answer) : Effect.succeed(answer);
          }),
      }),
    );
  return {
    submitted,
    layer: Layer.mergeAll(
      Layer.succeed(Signer.Sender)(sender),
      Layer.succeed(Signer.Signer)({
        accounts: Effect.succeed([alice]),
        signMessage: script.signMessage ?? (() => Effect.succeed("0x5161")),
        signTypedData: script.signTypedData ?? (() => Effect.succeed("0x5162")),
      }),
      Transport.chains([mainnet.pipe(nodeOf(1)), base.pipe(nodeOf(8453))]),
    ),
  };
};
