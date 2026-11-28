import { t } from "./i18n.js";

export function registerOfflineShell() {
  if (!import.meta.env.PROD || import.meta.env.MODE !== "web" || !("serviceWorker" in navigator)) return;

  const worker = navigator.serviceWorker;
  const base = import.meta.env.BASE_URL;
  let wasControlled = Boolean(worker.controller);
  let reloading = false;
  worker.addEventListener("controllerchange", () => {
    if (wasControlled && !reloading) {
      reloading = true;
      location.reload();
    }
    wasControlled = true;
  });

  worker.register(`${base}sw.js`, { scope: base }).then((registration) => {
    const refreshPrompt = (waiting) => {
      if (!waiting || document.querySelector(".sw-update-toast")) return;
      const bar = document.createElement("div");
      bar.className = "sw-update-toast";
      const status = document.createElement("span");
      status.textContent = t("ui.update.available");
      status.setAttribute("role", "status");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = t("ui.update.reload");
      button.addEventListener("click", () => waiting.postMessage("skipWaiting"));
      bar.append(status, button);
      document.body.append(bar);
    };
    refreshPrompt(registration.waiting);
    registration.addEventListener("updatefound", () => {
      const installing = registration.installing;
      installing?.addEventListener("statechange", () => {
        if (installing.state === "installed" && worker.controller) refreshPrompt(registration.waiting ?? installing);
      });
    });
    setInterval(() => registration.update().catch(() => {}), 30 * 60 * 1000);
  }).catch(() => {});
}
