import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Rode com `npm test` (test/run.mjs), que corrige a letra do drive no Windows. Testes em test/.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
});
