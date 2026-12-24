import { usePlace } from "./ethect.ts";
import { SafePage } from "./SafePage.tsx";
import { TabPage } from "./TabPage.tsx";

export function App() {
  return (
    <main>
      <h1>Pay a list</h1>
      <Here />
    </main>
  );
}

function Here() {
  switch (usePlace()) {
    case "asking":
      return <p>Looking for your Safe…</p>;
    case "safe":
      return <SafePage />;
    case "tab":
      return <TabPage />;
    case "frame":
      // The site around could hide what is clicked on: no wallet is offered here.
      return (
        <p role="alert">
          The site around this page is not Safe, or Safe is slow to answer.{" "}
          <a href={location.href} target="_blank" rel="noreferrer">
            Open the page itself
          </a>
          .
        </p>
      );
  }
}
