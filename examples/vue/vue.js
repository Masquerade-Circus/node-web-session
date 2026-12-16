import { createApp } from "vue";
import Counter from "./Counter.vue";

export function mount() {
  createApp(Counter).mount("#app");
}
