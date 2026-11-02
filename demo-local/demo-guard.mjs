// Preloaded with `node --import` before the Express API or migration runner starts.
// It forces the isolated Demo Day database and prevents repository .env files from
// supplying production credentials: dotenv never overrides variables that already exist.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEMO_DB = { host: "127.0.0.1", port: "55432", database: "medpath_demo", user: "medpath_demo" };
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const defaultEnvFile = path.join(homedir(), ".medpath-demo", "demo.env");

// Every variable the API reads. Anything the demo env file omits is forced to "" so a
// repository .env cannot supply it.
const MANAGED_KEYS = [
  "DATABASE_URL", "JWT_SECRET", "CORS_ORIGIN", "PORT", "NODE_ENV", "LOG_QUERIES",
  "AI_SERVICE_URL", "AI_SERVICE_TOKEN", "GROQ_API_KEY", "GROQ_MODEL", "ANTHROPIC_API_KEY",
  "DOCUMENT_ASK_RATE_LIMIT",
];
const GEMINI_KEYS = ["GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_OCR_MODEL"];

export function assertDemoDatabaseUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("DATABASE_URL is missing or invalid.");
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const problems = [];
  if (!["postgres:", "postgresql:"].includes(url.protocol)) problems.push("protocol must be postgres");
  if (url.hostname !== DEMO_DB.host) problems.push(`host must be ${DEMO_DB.host}`);
  if (url.port !== DEMO_DB.port) problems.push(`port must be ${DEMO_DB.port}`);
  if (database !== DEMO_DB.database) problems.push(`database must be ${DEMO_DB.database}`);
  if (decodeURIComponent(url.username) !== DEMO_DB.user) problems.push(`user must be ${DEMO_DB.user}`);
  if (url.search) problems.push("connection query parameters are not allowed");
  if (problems.length) throw new Error(`Refusing to start: ${problems.join("; ")}.`);
}

function parseEnvFile(file) {
  const values = {};
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const index = line.indexOf("=");
    if (index < 1) continue;
    values[line.slice(0, index).trim()] = line.slice(index + 1).trim().replace(/^"(.*)"$/, "$1");
  }
  return values;
}

export function applyDemoEnvironment() {
  const file = path.resolve(process.env.MEDPATH_DEMO_ENV_FILE || defaultEnvFile);
  const relative = path.relative(repoRoot, file);
  if (!relative.startsWith("..") && !path.isAbsolute(relative)) {
    throw new Error("Refusing to start: the demo env file must be stored outside the Git repository.");
  }
  if (!existsSync(file)) throw new Error("Demo env file not found. Run: demo-local\\demo.ps1 init");
  const values = parseEnvFile(file);
  const allowGemini = process.env.MEDPATH_DEMO_ALLOW_GEMINI === "1";
  const inheritedGemini = Object.fromEntries(GEMINI_KEYS.map((key) => [key, process.env[key]]));
  for (const key of MANAGED_KEYS) process.env[key] = values[key] ?? "";
  for (const key of GEMINI_KEYS) {
    // Gemini settings pass through only when explicitly enabled for the approved live step.
    process.env[key] = allowGemini ? (inheritedGemini[key] || values[key] || "") : "";
  }
  assertDemoDatabaseUrl(process.env.DATABASE_URL);
  if (!process.env.AI_SERVICE_URL.startsWith("http://127.0.0.1")) {
    throw new Error("Refusing to start: AI_SERVICE_URL must be a loopback address.");
  }
  process.env.MEDPATH_DEMO_ACTIVE = "1";
  process.env.HOST = "127.0.0.1";
}

try {
  applyDemoEnvironment();
} catch (error) {
  console.error(`[demo-guard] ${error.message}`);
  process.exit(1);
}
