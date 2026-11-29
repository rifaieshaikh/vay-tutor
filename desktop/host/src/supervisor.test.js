const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  apiArguments,
  certificateNames,
  ensureWhatsappToken,
  mongoArguments,
  mongoUrl,
  pythonHome,
  serviceEnvironment,
} = require("./supervisor");

test("the packaged MongoDB stays on localhost without a replica set", () => {
  const args = mongoArguments(path.join("data-root"));
  assert.deepEqual(args.slice(0, 6), [
    "--dbpath", path.join("data-root", "db"),
    "--bind_ip", "127.0.0.1",
    "--port", "27017",
  ]);
  assert.equal(args.includes("--replSet"), false);
});

test("the API serves the frontend over HTTPS and does not publish MongoDB", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vay-host-"));
  const paths = {
    dataDir,
    frontendDir: "/frontend",
    backendDir: "/backend",
    pythonBin: path.join("python", "python.exe"),
    mongoBin: path.join("mongo", "mongod.exe"),
    mongoToolsDir: path.join("mongo"),
  };
  const env = serviceEnvironment(paths, 8443);
  assert.equal(env.STATIC_DIR, "/frontend");
  assert.equal(env.COOKIE_SECURE, "1");
  assert.equal(env.MONGO_URL, mongoUrl(27017));
  assert.equal(env.MONGO_URL.includes("replicaSet"), false);
  assert.equal(env.MONGO_URL.includes("0.0.0.0"), false);
  assert.equal(env.MONGO_TOOLS_DIR, path.join("mongo"));
  assert.equal(env.WHATSAPP_SERVICE_URL, "http://127.0.0.1:8765");
  assert.equal(typeof env.WHATSAPP_SERVICE_TOKEN, "string");
  assert.equal(env.WHATSAPP_SERVICE_TOKEN.length > 16, true);
  assert.equal(ensureWhatsappToken(dataDir), env.WHATSAPP_SERVICE_TOKEN);
  const args = apiArguments(paths, 8443);
  assert.equal(args[args.indexOf("--host") + 1], "0.0.0.0");
  assert.equal(args[args.indexOf("--port") + 1], "8443");
  assert.equal(args.includes("--ssl-certfile"), true);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("the host certificate names this computer and localhost", () => {
  const names = certificateNames();
  assert.equal(names.some((item) => item.value === "localhost"), true);
  assert.equal(names.some((item) => item.ip === "127.0.0.1"), true);
});

test("PYTHONHOME is only set for the standalone layout under bin", () => {
  assert.equal(pythonHome(path.join("python", "python.exe")), null);
  assert.equal(pythonHome(path.join("python", "python")), null);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vay-py-"));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vay-data-"));
  fs.mkdirSync(path.join(root, "bin"));
  fs.mkdirSync(path.join(root, "lib"));
  assert.equal(pythonHome(path.join(root, "bin", "python3")), root);
  assert.equal(serviceEnvironment({
    dataDir,
    frontendDir: "/frontend",
    backendDir: "/backend",
    pythonBin: path.join("python", "python.exe"),
  }, 8443).PYTHONHOME, undefined);
  assert.equal(serviceEnvironment({
    dataDir,
    frontendDir: "/frontend",
    backendDir: "/backend",
    pythonBin: path.join(root, "bin", "python3"),
  }, 8443).PYTHONHOME, root);
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(dataDir, { recursive: true, force: true });
});
