import "dotenv/config";
import express from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { initializeDatabase, pool } from "./db";
import { apiRouter } from "./routes";
import { assertEncryptionKey } from "./security";

const app = express();
const isProduction = process.env.APP_ENV === "production";

if (isProduction && process.env.COOKIE_SECURE !== "true") {
    throw new Error("COOKIE_SECURE=true is required in production");
}

app.disable("x-powered-by");
app.set("trust proxy", isProduction ? 1 : false);
app.use(helmet({
    hsts: false,
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'none'"],
            frameAncestors: ["'none'"],
            baseUri: ["'none'"]
        }
    },
    crossOriginResourcePolicy: { policy: "same-origin" }
}));
app.use(cookieParser());
app.use(express.json({ limit: "32kb", strict: true }));

app.get("/health", (_req, res) => {
    res.json({ status: "ok", application: "Vaccination Management API" });
});

app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");
    next();
});

app.use("/api", apiRouter);

app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof SyntaxError) {
        return res.status(400).json({ error: "Invalid request body" });
    }

    console.error("Unhandled API error");
    return res.status(500).json({ error: "Internal server error" });
});

const port = Number(process.env.PORT || 4000);
const host = process.env.HOST || "127.0.0.1";

assertEncryptionKey();

initializeDatabase().then(() => {
    app.listen(port, host, () => {
        console.log(`API listening on ${host}:${port}`);
    });
}).catch(error => {
    console.error("Application startup failed:", error);
    process.exit(1);
});

process.on("SIGTERM", () => {
    void pool.end().then(() => process.exit(0));
});
