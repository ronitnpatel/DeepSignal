import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const [command = "dev", ...args] = process.argv.slice(2);
const python = process.env.CROSS_MARKET_PYTHON || "python";
const socket = createServer();

const port = await new Promise((resolve, reject) => {
  socket.once("error", reject);
  socket.listen(0, "127.0.0.1", () => {
    const { port } = socket.address();
    socket.close(error => error ? reject(error) : resolve(port));
  });
});

const token = randomBytes(32).toString("hex");
const env = {
  ...process.env,
  CROSS_MARKET_SERVICE_URL: "http://127.0.0.1:" + port,
  CROSS_MARKET_SERVICE_TOKEN: token,
};

const children = [
  spawn(python, ["-B", "-m", "cross_market.server", "--port", String(port)], { env, stdio: "inherit" }),
  spawn(process.execPath, [fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url)), command, ...args],
    { env, stdio: "inherit" }),
];

let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
  process.exitCode = code;
}

for (const child of children) {
  child.on("error", error => {
    console.error("Could not start DeepSignal:", error.message);
    stop(1);
  });
  child.on("exit", code => stop(code ?? 1));
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
