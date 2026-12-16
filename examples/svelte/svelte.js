import { mount as mountComponent } from "svelte";
import Counter from "./Counter.svelte";

export function mount() {
  mountComponent(Counter, { target: document.getElementById("app") });
}
