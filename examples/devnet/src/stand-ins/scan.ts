// Runs in the page: the phone. It scans a code when one clicks its link, copies it, or opens an app with it.
const scan = (code: string) =>
  void fetch("/__stand-ins/scan", { method: "POST", body: code }).catch(() => {});

addEventListener("click", (event) => {
  // The path goes into a shadow root too, where the target stops at the tag.
  const pressed = event.composedPath().find((node) => node instanceof HTMLAnchorElement);
  const link = pressed?.href ?? "";
  const code = link.startsWith("wc:") ? link : new URL(link || "a:").searchParams.get("uri");
  if (!code?.startsWith("wc:")) return;
  event.preventDefault();
  scan(code);
});

const { clipboard } = navigator;
const write = clipboard.writeText.bind(clipboard);
clipboard.writeText = async (text) => (text.startsWith("wc:") ? scan(text) : write(text));

if (window === top) {
  const note = document.createElement("small");
  note.innerHTML = `Press “Copy link”: the test phone scans the code.<br />
    <a href="/stand-ins/safe.html">Open the page inside a Safe</a>`;
  note.style.cssText = "position: fixed; bottom: 1rem; left: 1rem";
  document.body.append(note);
}
