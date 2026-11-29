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
 * by brace depth, skipping over strings.
 */
export const stream: Framing = {
  terminator: "\n",
  splitter: () => {
    const decoder = new TextDecoder();
    let buffer = "";
    let scanned = 0;
    let depth = 0;
    let inString = false;
    let escaped = false;
    return (chunk) => {
      buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
      const texts: Array<string> = [];
      let start = 0;
      for (; scanned < buffer.length; scanned++) {
        const char = buffer[scanned];
        if (inString) {
          if (escaped) escaped = false;
          else if (char === "\\") escaped = true;
          else if (char === '"') inString = false;
        } else if (char === '"') inString = true;
        else if (char === "{" || char === "[") depth++;
        else if ((char === "}" || char === "]") && --depth === 0) {
          texts.push(buffer.slice(start, scanned + 1));
          start = scanned + 1;
        }
      }
      buffer = buffer.slice(start);
      scanned -= start;
      return texts;
    };
  },
};
