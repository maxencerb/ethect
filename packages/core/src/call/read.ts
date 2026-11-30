import type { Effect } from "effect";
import { todo } from "../internal/todo.ts";
import type * as Transport from "../transport/service.ts";
import type { Error, ReadOptions, View } from "./Call.ts";

/** Reads a call: what its function returns, or the error it reverts with. */
export const read: <A, E>(
  call: View<A, E>,
  options?: ReadOptions,
) => Effect.Effect<A, E | Error, Transport.Transport> = () => todo("Call.read");
