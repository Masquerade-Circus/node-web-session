/** @jsx createElement */
import { Component, render } from "inferno";
import { createElement } from "inferno-create-element";

class Counter extends Component {
  state = { count: 0 };

  render() {
    return (
      <div>
        <button type="button" onClick={() => this.setState(({ count }) => ({ count: count + 1 }))}>
          Increment count
        </button>{" "}
        <output aria-label="Count">{this.state.count}</output>
      </div>
    );
  }
}

export function mount() {
  render(<Counter />, document.getElementById("app"));
}
