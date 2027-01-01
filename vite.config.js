import { sveltekit } from "@sveltejs/kit/vite";
import { svelteTesting } from "@testing-library/svelte/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  // Baked into the bundle at build time so the footer can show which build the
  // UI is serving. Evaluated once per build (and once per dev/test startup).
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [sveltekit(), svelteTesting(), tailwindcss()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["src/test-setup.js"],
    reporter: ["default", "junit"],
    outputFile: {
      junit: "./reports/junit.xml",
    },
    coverage: {
      reporter: ["lcov", "text"],
      // screenrender.js is a vendored port of pixel2mqtt's MIT-licensed pixel
      // renderer (byte-for-byte behaviour matters there, not our test style),
      // so it is excluded from our own coverage thresholds.
      // The Svelte presentation layer (the dashboard page and its preview
      // component) is exercised by tests/smoke.test.js and the CI docker smoke
      // test; the coverage thresholds apply to lib/server and server routes.
      exclude: [
        "src/lib/render/screenrender.js",
        "src/routes/+page.svelte",
        "src/lib/components/**",
      ],
      thresholds: {
        statements: 80,
        branches: 50,
        functions: 80,
        lines: 80,
      },
    },
  },
});
