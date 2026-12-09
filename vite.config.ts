import { defineConfig } from "vitest/config";

// `vite build --mode artifact` makes the claude.ai Artifact build: one JS file, no Supabase code.
export default defineConfig(({ mode }) => ({
  build: mode === "artifact"
    ? { outDir: "dist-artifact", modulePreload: false, rollupOptions: { output: { inlineDynamicImports: true } } }
    : {},
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
}));
