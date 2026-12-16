/** @jsxRuntime automatic */
/** @jsxImportSource preact */
import { render } from "preact";
import { useState } from "preact/hooks";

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
  render(<Counter />, document.getElementById("app"));
}
