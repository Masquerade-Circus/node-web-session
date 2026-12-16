// Also loaded into Chromium verbatim. Keep the function independent of the Node host.
export function renderCounter({ surface, scenario }) {
  const document = surface.ownerDocument;
  const root = document.createElement("div");
  root.id = "app";
  const button = document.createElement("button");
  button.setAttribute("type", "button");
  button.textContent = "Increment count";
  const output = document.createElement("output");
  output.setAttribute("aria-label", "Count");

  let count = 0;
  output.textContent = String(count);
  button.addEventListener("click", () => {
    output.textContent = String(++count);
  });
  root.append(button, output);
  surface.appendChild(root);

  if (scenario === "interactivity") {
    if (!button.isConnected || typeof button.click !== "function" || output.textContent !== "0") {
      return { invalid: "The mounted counter did not expose a ready button and count 0" };
    }
    button.click();
    // The fixture updates synchronously in the listener. Observe that update in the same tree.
    if (root.parentNode !== surface || root.querySelector("output") !== output || output.textContent !== "1") {
      return { invalid: "The same counter did not reach 1 after the click" };
    }
  }
  return { html: root.outerHTML };
}
