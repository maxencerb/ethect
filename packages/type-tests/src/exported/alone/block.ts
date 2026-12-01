/** The head of the chain alone: the module `Block` by its own path, and never `@ethect/core`. */
import * as Block from "@ethect/core/Block";

export const heads = Block.watch;
