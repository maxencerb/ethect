/** Typed data alone: the module `TypedData` by its own path, and never `@ethect/core`. */
import * as Abi from "@ethect/core/Abi";
import * as TypedData from "@ethect/core/TypedData";

export const Vote = TypedData.make("Vote", { proposal: Abi.uint256, support: Abi.uint8 });
export const vote = (proposal: bigint) =>
  Vote({ domain: { name: "Governor" }, message: { proposal, support: 1 } });
export const same = (data: TypedData.TypedData): TypedData.TypedData => data;
export const nested = <A>(vote: TypedData.Struct<A>) => TypedData.make("Votes", { vote });
