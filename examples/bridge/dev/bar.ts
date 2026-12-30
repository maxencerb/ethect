// Runs in the page under `vp dev`: moves the time of both chains, and does what goes wrong.
import { addToBar } from "../../devnet/src/bar.ts";

const buttons = {
  hour: "An hour later",
  day: "A day later",
  days: "5 days later",
  refuse: "Refuse the claims",
  pause: "Pause, or open again",
};

for (const [path, text] of Object.entries(buttons)) {
  const button = document.createElement("button");
  button.textContent = text;
  button.addEventListener("click", async () => {
    button.disabled = true;
    await fetch(`/__chains/${path}`, { method: "POST" });
    button.disabled = false;
  });
  addToBar(button);
}
