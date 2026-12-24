// What React weighs alone: one component with a state and an effect.
import { createElement as h, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

const App = () => {
  const [count, setCount] = useState(0);
  useEffect(() => void (document.title = `${count}`), [count]);
  return h("button", { onClick: () => setCount((last) => last + 1) }, count);
};

createRoot(document.body).render(h(App));
