import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";
const docker = isWindows ? "docker.exe" : "docker";

function run(command, args) {
    const result = spawnSync(command, args, {
        cwd: root,
        stdio: "inherit"
    });

    if (result.error) {
        throw new Error(`${command} could not be started. Install Docker Desktop and Node.js 22+.`);
    }

    if (result.status !== 0) {
        throw new Error(`${command} exited with code ${result.status ?? "unknown"}.`);
    }
}

async function waitForApp(url) {
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
            if (response.ok) return;
        } catch {
            // The web container may still be starting.
        }
        await new Promise(resolve => setTimeout(resolve, 2000));
    }
    throw new Error("The app did not become ready in 90 seconds. Check `docker compose ps` and container logs.");
}

try {
    run(docker, ["info"]);

    const environmentPath = path.join(root, ".env");
    if (!existsSync(environmentPath)) {
        run(process.execPath, [path.join(root, "scripts", "create-demo-env.mjs")]);
    }

    run(docker, ["compose", "up", "--build", "-d"]);

    const environment = readFileSync(environmentPath, "utf8");
    const portValue = environment.match(/^APP_PORT=(\d+)$/m)?.[1] ?? "8080";
    const url = `http://localhost:${portValue}`;
    console.log(`Waiting for ${url} ...`);
    await waitForApp(url);
    console.log(`Opening ${url}`);

    if (isWindows) {
        const browser = spawn("cmd.exe", ["/c", "start", "", url], {
            cwd: root,
            detached: true,
            stdio: "ignore"
        });
        browser.unref();
    } else {
        const opener = process.platform === "darwin" ? "open" : "xdg-open";
        const browser = spawn(opener, [url], { detached: true, stdio: "ignore" });
        browser.unref();
    }
} catch (error) {
    console.error(error instanceof Error ? error.message : "Could not start the app.");
    process.exitCode = 1;
}
