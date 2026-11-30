import { todoSync } from "../../internal/todo.ts";
import type { Layout, Type } from "../Type.ts";

/**
 * The layout of a type: read from its annotation, at the encoded end of the
 * schema, so a type that went through a transformation still has one.
 */
export const layoutOf: (type: Type<any>) => Layout = () => todoSync("layoutOf");
