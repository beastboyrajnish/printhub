import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  accountId: "b48a2ba5791108c8f01564550c3d7f20",
  worker: defineWorker({
    name: "printhub-web",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-18",
    workersDev: true,
    previewUrls: true,
    domains: ["printthub.in", "www.printthub.in"],
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
    },
  }),
});
