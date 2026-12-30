/**
 * The filters of a transport made of several. A filter is on the node that made it, and nodes number
 * theirs: another one may have a filter under the same id, of a contract that nobody asked for. So
 * the id given to the program says which member made the filter.
 *
 * ```text
 * eth_newFilter, eth_newBlockFilter,     the member answers 0x1, and the program is given a mark,
 * eth_newPendingTransactionFilter        the place of the member, and that id: 0xf117e500021
 * eth_getFilterChanges,                  the member is read back from the id, and asked for its 0x1
 * eth_getFilterLogs, eth_uninstallFilter
 * ```
 *
 * Nothing is kept, so there is nothing to forget. A member that is itself made of several adds its
 * own mark first.
 */
import { Effect } from "effect";
import { RpcError } from "../errors/RpcError.ts";
import { codes } from "../internal/rpcCodes.ts";
import type { Member, Request } from "./Transport.ts";

const makes: ReadonlySet<string> = new Set([
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
]);

const asks: ReadonlySet<string> = new Set([
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
]);

const MARK = "0xf117e5";
const MARKED = new RegExp(`^${MARK}([0-9a-f]{4})([0-9a-f]*)$`, "i");

/** The requests of the member at `index`, whose filters are given with its place in their id. */
export const marking =
  (index: number, send: Member["request"]): Member["request"] =>
  (request) =>
    makes.has(request.method)
      ? Effect.map(send(request), (id) =>
          typeof id === "string" && id.startsWith("0x")
            ? `${MARK}${index.toString(16).padStart(4, "0")}${id.slice(2)}`
            : id,
        )
      : send(request);

/** Whether a request is about a filter that was made before. */
export const isOfFilter = ({ method }: Request): boolean => asks.has(method);

/** The member that made the filter a request is about, and what it is asked. */
export const madeBy = (
  members: ReadonlyArray<Member>,
  { method, params }: Request,
): { readonly member: Member; readonly request: Request } | undefined => {
  const [, place, id] = (Array.isArray(params) && MARKED.exec(String(params[0]))) || [];
  const member = place === undefined ? undefined : members[Number.parseInt(place, 16)];
  return member && { member, request: { method, params: [`0x${id}`] } };
};

/** What a node says of a filter that it does not have, with why. */
export const notFound = (why: string): RpcError =>
  new RpcError({
    code: codes.InvalidInput,
    message: `filter not found: ${why}`,
    reason: { _tag: "InvalidInput" },
  });
