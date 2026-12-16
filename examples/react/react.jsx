/** @jsxRuntime automatic */
import { useState } from "react";
import { createRoot } from "react-dom/client";

function Counter() {
  const [count, setCount] = useState(0);

  return (
    <div>
      <button type="button" onClick={() => setCount((current) => current + 1)}>
        Increment count
      </button>{" "}
      <output aria-label="Count">{count}</output>
    </div>
  );
}

export function mount() {
  createRoot(document.getElementById("app")).render(<Counter />);
}
