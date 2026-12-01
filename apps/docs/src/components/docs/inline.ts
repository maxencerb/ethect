// The one piece of Markdown a prop can hold: `code` between backticks. A prop is a plain
// string, so it is escaped first.
const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export const inline = (text: string): string =>
  escape(text).replace(/`([^`]+)`/g, "<code>$1</code>");
