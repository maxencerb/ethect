// Runs in the page: a click on the code, or on the link to an app, is the phone that scans it.
addEventListener("click", (event) => {
  const link = (event.target as Element).closest("a")?.href ?? "";
  const code = link.startsWith("wc:") ? link : new URL(link || "a:").searchParams.get("uri");
  if (!code?.startsWith("wc:")) return;
  event.preventDefault();
  void fetch("/__stand-ins/scan", { method: "POST", body: code });
});

if (window === top) {
  const note = document.createElement("small");
  note.innerHTML = `Click a code: the test phone scans it.<br />
    <a href="/stand-ins/safe.html">Open the page inside a Safe</a>`;
  note.style.cssText = "position: fixed; top: 1rem; left: 1rem";
  document.body.append(note);
}
