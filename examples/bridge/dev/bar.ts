// Runs in the page under `vp dev`: moves the time of both chains, and does what goes wrong.
const buttons = {
  hour: "An hour later",
  day: "A day later",
  days: "5 days later",
  refuse: "Refuse the claims",
  pause: "Pause, or open again",
};

const bar = document.createElement("div");
bar.style.cssText =
  "position: fixed; bottom: 1rem; left: 1rem; display: flex; flex-wrap: wrap; gap: .5rem; max-width: 60vw";
for (const [path, text] of Object.entries(buttons)) {
  const button = document.createElement("button");
  button.textContent = text;
  button.addEventListener("click", async () => {
    button.disabled = true;
    await fetch(`/__chains/${path}`, { method: "POST" });
    button.disabled = false;
  });
  bar.append(button);
}
document.body.append(bar);
export {};
