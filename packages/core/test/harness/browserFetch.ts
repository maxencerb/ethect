import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

/** What a page may send without asking: https://fetch.spec.whatwg.org/#cors-safelisted-request-header */
const safelisted = ["accept", "accept-language", "content-language"];

/** What a browser writes itself, whatever the page says. */
const itsOwn = ["content-length", "host", "connection"];

/** What a public node lets a page send: the answer of `mainnet.base.org` to a preflight. */
const nodeAllows = ["content-type", "authorization", "user-agent"];

/**
 * The HTTP client of a page, in front of a node on another origin. The page asks the node
 * for permission to send the headers of a request, as a browser does, and one that `allows`
 * leaves out fails the request before it is sent. `sent` holds the headers of the others.
 */
export const make = (
  answer: (body: any) => unknown,
  allows: ReadonlyArray<string> = nodeAllows,
) => {
  const sent: Array<Record<string, string>> = [];
  const fetch = async (_url: RequestInfo | URL, init?: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init?.headers));
    for (const name of itsOwn) delete headers[name];
    const refused = Object.keys(headers).filter(
      (name) => ![...safelisted, ...allows].includes(name),
    );
    if (refused.length > 0) {
      throw new TypeError(`Request header field ${refused.join(", ")} is not allowed`);
    }
    sent.push(headers);
    const body = await new Response(init?.body).json();
    return new Response(JSON.stringify(answer(body)));
  };
  return {
    sent,
    layer: Layer.provide(
      FetchHttpClient.layer,
      Layer.succeed(FetchHttpClient.Fetch)(fetch as typeof globalThis.fetch),
    ),
  };
};
