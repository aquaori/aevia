import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backend = path.join(root, "apps/backend");
const dir = path.resolve(backend, process.env.APG_DIR || "../../data/apg");
const trustPath = path.resolve(backend, process.env.APG_TRUST_STORE || "../../data/apg/trust.json");
const setup = path.join(dir, ".setup-native");
mkdirSync(setup, { recursive: true, mode: 0o700 });
const binary = path.join(setup, process.platform === "win32" ? "apg.exe" : "apg");
const env = { ...process.env, APG_DIR: dir, APG_TRUST_STORE: trustPath, APG_TRUST_POLICY: "require-signed" };
const invoke = (command, args) => {
	const result = spawnSync(command, args, { cwd: backend, env, encoding: "utf8", windowsHide: true });
	if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr);
	return result.stdout.trim();
};
invoke("go", ["build", "-o", binary, "./cmd/apg"]);
// Signing authority must stay outside the source tree served by the dev frontend.
const keyDir = path.join(homedir(), ".aevia", "apg-signing");
mkdirSync(keyDir, { recursive: true, mode: 0o700 });
const key = path.join(keyDir, createHash("sha256").update(dir).digest("hex") + ".key");
const legacyKey = path.join(setup, "private.key");
if (!existsSync(key) && existsSync(legacyKey)) {
	copyFileSync(legacyKey, key, constants.COPYFILE_EXCL);
	chmodSync(key, 0o600);
	unlinkSync(legacyKey);
}
const trust = existsSync(trustPath) ? JSON.parse(readFileSync(trustPath, "utf8")) : { version: 1, keys: {} };
if (!existsSync(key)) {
	if (trust.keys["native-setup"]) throw new Error("native-setup already exists in the trust store; use the existing deployment signing key.");
	trust.keys["native-setup"] = invoke(binary, ["keygen", key]);
	mkdirSync(path.dirname(trustPath), { recursive: true });
	writeFileSync(trustPath, JSON.stringify(trust, null, 2) + "\n", { mode: 0o600 });
}
if (!trust.keys["native-setup"]) throw new Error("The native signing key is not present in the deployment trust store.");
const installed = new Set(invoke(binary, ["list"]).split("\n").map(line => line.split("\t")[0]));
const artifacts = mkdtempSync(path.join(setup, "packages-"));
for (const name of ["native-brushes", "native-shapes", "native-text", "native-stickers", "native-eraser", "native-palette"]) {
	const id = "aevia." + name;
	if (installed.has(id)) { console.log(`${id}: already installed; kept its current enabled/disabled state`); continue; }
	const unsigned = path.join(artifacts, name + ".apg");
	const signed = path.join(artifacts, name + ".signed.apg");
	invoke(binary, ["pack", path.join(root, "plugins/official", name, "manifest.json"), unsigned]);
	invoke(binary, ["sign", unsigned, signed, "native-setup", key]);
	invoke(binary, ["install", signed]);
	invoke(binary, ["enable", id]);
	console.log(`${id}: installed and enabled`);
}
console.log("Native plugins are deployment-managed. Later changes use npm run apg -- disable|enable <id>.");
