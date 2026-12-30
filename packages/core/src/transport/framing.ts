/** How JSON texts are delimited on a socket, in both directions. */
export interface Framing {
  /** Appended to every JSON text sent. */
  readonly terminator: string;
  /**
   * Makes the splitter of one connection, fed every incoming chunk in order. `undefined` once a text
   * is longer than `most` characters, whether it ended or not.
   */
  readonly splitter: (
    most: number,
  ) => (chunk: string | Uint8Array) => ReadonlyArray<string> | undefined;
}

/** WebSocket: every frame is one JSON text. */
export const messages: Framing = {
  terminator: "",
  splitter: (most) => {
    const decoder = new TextDecoder();
    return (chunk) =>
      chunk.length > most ? undefined : [typeof chunk === "string" ? chunk : decoder.decode(chunk)];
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
  splitter: (most) => {
    const decoder = new TextDecoder();
    // what came of a text that has not ended: joined once, whatever the chunks it came in
    let begun: Array<string> = [];
    let length = 0;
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
          length += at + 1 - start;
          if (length > most) return undefined;
          texts.push(begun.join("") + came.slice(start, at + 1));
          begun = [];
          length = 0;
          depth = 0;
          start = at + 1;
        }
      }
      if (start < came.length) begun.push(came.slice(start));
      length += came.length - start;
      return length > most ? undefined : texts;
    };
  },
};
