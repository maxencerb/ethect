import { HttpRouter } from "effect/http";
import server from "./server.ts";

const { handler } = HttpRouter.toWebHandler(server, { disableLogger: true });

export default { fetch: (request: Request) => handler(request) };
