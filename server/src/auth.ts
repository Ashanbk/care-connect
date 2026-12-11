import type { NextFunction, Request, Response } from "express";
import { pool } from "./db";
import { hashToken, safeEqual } from "./security";

export type UserRole = "admin" | "clinician" | "patient";

export interface AuthenticatedUser {
    id: string;
    email: string;
    fullName: string;
    role: UserRole;
    patientId: string | null;
}

declare global {
    namespace Express {
        interface Request {
            user?: AuthenticatedUser;
            sessionTokenHash?: string;
        }
    }
}

export async function requireAuth(
    req: Request,
    res: Response,
    next: NextFunction
) {
    const token = req.cookies?.session;
    if (typeof token !== "string") {
        return res.status(401).json({ error: "Authentication required" });
    }

    try {
        const result = await pool.query(
            `SELECT u.id, u.email, u.full_name, u.role, u.patient_id,
                    s.token_hash, s.csrf_hash
             FROM sessions s
             JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = $1 AND s.expires_at > NOW()
               AND u.disabled_at IS NULL`,
            [hashToken(token)]
        );

        if (!result.rowCount) {
            return res.status(401).json({ error: "Session expired; sign in again" });
        }

        const row = result.rows[0];
        req.user = {
            id: row.id,
            email: row.email,
            fullName: row.full_name,
            role: row.role,
            patientId: row.patient_id
        };
        req.sessionTokenHash = row.token_hash;

        if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
            const cookieToken = req.cookies?.csrf;
            const headerToken = req.get("x-csrf-token");

            if (
                typeof cookieToken !== "string" ||
                typeof headerToken !== "string" ||
                !safeEqual(cookieToken, headerToken) ||
                !safeEqual(hashToken(cookieToken), row.csrf_hash)
            ) {
                return res.status(403).json({ error: "CSRF validation failed" });
            }
        }

        return next();
    } catch {
        return res.status(500).json({ error: "Could not verify session" });
    }
}

export function requireRole(...roles: UserRole[]) {
    return (req: Request, res: Response, next: NextFunction) => {
        if (!req.user || !roles.includes(req.user.role)) {
            return res.status(403).json({ error: "You are not allowed to perform this action" });
        }
        return next();
    };
}

export function clearSessionCookies(res: Response) {
    const secure = process.env.COOKIE_SECURE === "true";
    res.clearCookie("session", {
        httpOnly: true,
        secure,
        sameSite: "strict",
        path: "/api"
    });
    res.clearCookie("csrf", {
        secure,
        sameSite: "strict",
        path: "/"
    });
}
