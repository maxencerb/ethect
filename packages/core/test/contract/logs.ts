import { encodeAbiParameters, encodeEventTopics, type Abi } from "viem";
import type { Address, Hash, Hex } from "../../src/index.ts";
import type { Log } from "../../src/rpc.ts";

/** The hash of the block the logs of a test are in. */
export const blockHash = `0x${"b1".repeat(32)}` as Hash.Hash;
export const transactionHash = `0x${"a7".repeat(32)}` as Hash.Hash;

/** A log as a node sends it, in a block, at `index` in it. */
export const logOf = (
  address: Address.Address,
  topics: ReadonlyArray<Hex.Hex>,
  data: Hex.Hex,
  index = 0,
): Log.Log => ({
  address,
  topics,
  data,
  blockHash,
  blockNumber: 7n,
  transactionHash,
  transactionIndex: 0,
  logIndex: index,
  removed: false,
});

/**
 * The log a contract emits for an event, as viem encodes it from the compiled
 * ABI: `args` by name, the indexed ones in topics and the others in the data.
 */
export const emitted = (
  address: Address.Address,
  abi: Abi,
  eventName: string,
  args: Readonly<Record<string, unknown>>,
  index = 0,
): Log.Log => {
  const event = abi.find(
    (item) =>
      item.type === "event" &&
      item.name === eventName &&
      item.inputs.every((input) => input.name! in args),
  );
  if (event?.type !== "event") throw new Error(`no event ${eventName} takes these fields`);
  const data = event.inputs.filter((input) => !input.indexed);
  return logOf(
    address,
    encodeEventTopics({ abi: [event], args } as never) as ReadonlyArray<Hex.Hex>,
    encodeAbiParameters(
      data,
      data.map((input) => args[input.name!]),
    ),
    index,
  );
};

/** The fields an instance holds, as a plain object: what a decoded error or event is compared by. */
export const fieldsOf = (instance: object): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(instance));
