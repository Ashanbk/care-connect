import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const example = readFileSync(path.join(root, ".env.example"), "utf8");
const adminPassword = randomBytes(24).toString("base64url");
const values = {
    DB_ROOT_PASSWORD: randomBytes(24).toString("base64url"),
    DB_PASSWORD: randomBytes(24).toString("base64url"),
    BOOTSTRAP_ADMIN_PASSWORD: adminPassword,
    MESSAGE_ENCRYPTION_KEY: randomBytes(32).toString("base64")
};

let environment = example;
for (const [name, value] of Object.entries(values)) {
    environment = environment.replace(
        new RegExp(`^${name}=.*$`, "m"),
        `${name}=${value}`
    );
}

const target = path.join(root, ".env");
try {
    writeFileSync(target, environment, { encoding: "utf8", flag: "wx", mode: 0o600 });
} catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "EEXIST") {
        console.error(".env already exists. Refusing to overwrite secrets.");
        process.exitCode = 1;
    } else {
        throw error;
    }
}

if (process.exitCode !== 1) {
    console.log("Created a local demo .env file. Keep it private and do not commit it.");
    console.log(`Administrator: admin@example.test`);
    console.log(`Temporary password: ${adminPassword}`);
    console.log("Store the password safely; it is shown only once by this setup script.");
}
