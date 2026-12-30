/** How JSON texts are delimited on a socket, in both directions. */
export interface Framing {
  /** Appended to every JSON text sent. */
  readonly terminator: string;
  /** Makes the splitter of one connection, fed every incoming chunk in order. */
  readonly splitter: () => (chunk: string | Uint8Array) => ReadonlyArray<string>;
}

/** WebSocket: every frame is one JSON text. */
export const messages: Framing = {
  terminator: "",
  splitter: () => {
    const decoder = new TextDecoder();
    return (chunk) => [typeof chunk === "string" ? chunk : decoder.decode(chunk)];
  },
};

/**
 * A byte stream (IPC): JSON values follow each other with or without
 * whitespace in between, and a chunk can end anywhere, so values are delimited
 * by brace depth, skipping over strings. A brace that closes nothing ends a text,
 * which is no JSON: the connection ends with it.
 */
export const stream: Framing = {
  terminator: "\n",
  splitter: () => {
    const decoder = new TextDecoder();
    // what came of a text that has not ended: joined once, whatever the chunks it came in
    let begun: Array<string> = [];
    let depth = 0;
    let inString = false;
    let escaped = false;
    return (chunk) => {
      const came = typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
      const texts: Array<string> = [];
      let start = 0;
      for (let at = 0; at < came.length; at++) {
        const char = came[at];
        if (inString) {
          if (escaped) escaped = false;
          else if (char === "\\") escaped = true;
          else if (char === '"') inString = false;
        } else if (char === '"') inString = true;
        else if (char === "{" || char === "[") depth++;
        else if ((char === "}" || char === "]") && --depth <= 0) {
          texts.push(begun.join("") + came.slice(start, at + 1));
          begun = [];
          depth = 0;
          start = at + 1;
        }
      }
      if (start < came.length) begun.push(came.slice(start));
      return texts;
    };
  },
};
