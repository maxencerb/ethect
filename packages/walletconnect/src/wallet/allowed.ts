/** Whether a session allows what an app asks, and what it asks. */
import { Result } from "effect";
import type { Refusal } from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import * as Read from "../protocol/read.ts";
import * as Asks from "./asks.ts";
import { codes, refusal } from "./codes.ts";
import { methods } from "./methods.ts";
import type { Ask } from "./service.ts";

/** Why a session does not allow a request, if it does not. */
export const outside = (
  grants: ReadonlyArray<Namespaces.Grant>,
  chainId: number | undefined,
  method: string,
): Refusal | undefined => {
  if (chainId === undefined || !Namespaces.chainsOf(grants).includes(chainId)) {
    return refusal(
      codes.unauthorized,
      `This session has no account on chain ${chainId ?? "of this name"}: connect again with this chain`,
    );
  }
  if (Namespaces.allows(grants, chainId, method)) return undefined;
  return methods.includes(method)
    ? refusal(codes.unauthorized, `This session does not allow ${method} on chain ${chainId}`)
    : refusal(codes.unsupported, `This wallet does not answer ${Read.short(method)}`);
};

/** Reads what an app asks, for a session that allows it. */
export const reading = (
  grants: ReadonlyArray<Namespaces.Grant>,
  chainId: number | undefined,
  method: string,
  params: unknown,
): Result.Result<{ readonly ask: Ask; readonly chainId: number }, Refusal> => {
  const why = outside(grants, chainId, method);
  if (chainId === undefined || why !== undefined) return Result.fail(why!);
  const accounts = Namespaces.accountsOn(grants, chainId);
  return Result.map(Asks.read(method, params, { chainId, accounts }), (ask) => ({
    ask,
    chainId,
  }));
};
