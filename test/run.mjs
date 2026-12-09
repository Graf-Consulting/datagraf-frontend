// Ponto de entrada do `npm test`: roda o Vitest com a letra do drive em maiúscula. No Windows, o
// terminal do VS Code pode abrir com "c:\..." e o Vitest então carrega o próprio runner duas vezes
// ("Cannot read properties of undefined (reading 'config')"). Em outros sistemas não muda nada.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const upperDrive = (p) => p.replace(/^[a-z]:/, (d) => d.toUpperCase());
const root = upperDrive(fileURLToPath(new URL("..", import.meta.url)));
const cli = upperDrive(
  fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url)),
);
const { status } = spawnSync(process.execPath, [cli, "run", ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
});
process.exit(status ?? 1);
