import type { Indexed, Type } from "../Type.ts";

/** Marks an event field as stored in a topic. The type is the same one, and is encoded the same. */
export const indexed = <T>(type: Type<T>): Indexed<T> =>
  // the same schema as an object of its own: the type given is left as it is
  Object.assign(type.rebuild(type.ast) as Type<T>, { indexed: true as const });
