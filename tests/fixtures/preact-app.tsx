/** @jsxImportSource preact */
import { renderToString } from "preact-render-to-string";

declare const browser: unknown;

export const preferenceKey = "view-preference";

export function readPreferences() {
  return {
    local: localStorage.getItem(preferenceKey),
    windowLocal: window.localStorage.getItem(preferenceKey),
    session: sessionStorage.getItem(preferenceKey),
    windowSession: window.sessionStorage.getItem(preferenceKey),
  };
}

export function savePreferences({ local, session }: { local: string; session: string }) {
  localStorage.setItem(preferenceKey, local);
  window.sessionStorage.setItem(preferenceKey, session);
}

export function readApp() {
  return {
    browser,
    windowPath: window.location.pathname,
    path: location.pathname,
    text: document.getElementById("app")?.textContent ?? null,
    windowText: window.document.getElementById("app")?.textContent ?? null,
    state: history.state,
    length: history.length,
  };
}

export function mount() {
  const preferences = readPreferences();
  document.body.innerHTML = renderToString(
    <main id="app" data-view={preferences.local}>
      {location.pathname}
    </main>,
  );
  return { ...readApp(), preferences };
}

export function mountWithObserver() {
  mount();
  const target = document.body;
  const records: MutationRecord[] = [];
  const callbackRoutes: string[] = [];
  const observer = new MutationObserver((batch) => {
    records.push(...batch);
    callbackRoutes.push(location.pathname);
  });
  observer.observe(target, { attributes: true, attributeFilter: ["data-observed"] });
  return { target, records, callbackRoutes, observer };
}

export function navigate(label: string) {
  history.pushState(label, "", `/${label}`);
  mount();
}

export function listenForTraversal() {
  const states: unknown[] = [];
  window.addEventListener("popstate", (event) => states.push(event.state));
  return states;
}
