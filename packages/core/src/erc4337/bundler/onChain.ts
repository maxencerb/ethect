/** A bundler runs one chain: what is given to it, and the node that is read for it, are on it. */
import { Effect } from "effect";
import { chainId } from "../../internal/chainId.ts";
import type { SignerError } from "../../signer/errors.ts";
import { failed } from "../../signer/local/signs.ts";
import type { Transport } from "../../transport/service.ts";
import type { Bundler } from "./service.ts";

type Service = Bundler["Service"];

const mismatch = (what: string, asked: number, { chainId }: Service) =>
  asked === chainId
    ? Effect.void
    : Effect.fail(
        failed(
          { _tag: "ChainMismatch" },
          `${what} chain ${asked}, and the bundler is on chain ${chainId}`,
        ),
      );

/** Whether the calls are for its chain. */
export const callsOnChain = (bundler: Service, asked: number): Effect.Effect<void, SignerError> =>
  mismatch("The calls are for", asked, bundler);

/**
 * Whether the node in context is on it. One that cannot say is not contradicted: its answers will.
 */
export const nodeOnChain = (bundler: Service): Effect.Effect<void, SignerError, Transport> =>
  chainId.pipe(
    Effect.catch(() => Effect.succeed(bundler.chainId)),
    Effect.flatMap((asked) => mismatch("The node is on", asked, bundler)),
  );
