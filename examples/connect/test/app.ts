import { fileURLToPath } from "node:url";
import { standInsTest } from "@ethect/examples-devnet/stand-ins";

export const test = standInsTest(fileURLToPath(new URL("..", import.meta.url)));
