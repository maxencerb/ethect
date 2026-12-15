import { hydrates, pathsIn } from "./hydrates.ts";

hydrates("guides", ["/", "/no-such-page", ...pathsIn("getting-started", "guides", "concepts")]);
