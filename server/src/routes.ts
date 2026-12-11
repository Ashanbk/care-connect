import { randomUUID } from "node:crypto";
import { Router, type Response } from "express";
import bcrypt from "bcryptjs";
import { rateLimit } from "express-rate-limit";
import type { PoolClient } from "pg";
import { z } from "zod";
import { clearSessionCookies, requireAuth, requireRole } from "./auth";
import { pool } from "./db";
import { createToken, decryptMessage, encryptMessage, hashToken } from "./security";

export const apiRouter = Router();
const sessionLifetimeMs = 8 * 60 * 60 * 1000;
const cookieSecure = process.env.COOKIE_SECURE === "true";
const dummyPasswordHash = bcrypt.hash(randomUUID(), 12);

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many sign-in attempts. Try again later." }
});
const invitationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many invitation attempts. Try again later." }
});
const messageLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Message limit reached. Try again later." }
});

const LoginSchema = z.object({
    email: z.string().email().max(254),
    password: z.string().min(1).max(128)
});
const InvitationSchema = z.object({
    email: z.string().email().max(254),
    fullName: z.string().trim().min(1).max(120)
});
const AcceptInvitationSchema = z.object({
    token: z.string().min(30).max(100),
    password: z.string().min(14).max(128)
});
const PatientSchema = z.object({
    email: z.string().email().max(254),
    name: z.string().trim().min(1).max(120),
    age: z.number().int().min(0).max(130).optional()
});
const MessageSchema = z.object({
    body: z.string().trim().min(1).max(4000)
});
const VaccinationSchema = z.object({
    vaccineName: z.string().trim().min(1).max(120),
    doseNumber: z.number().int().min(1).max(20),
    administeredAt: z.string().datetime().optional()
});

function setSessionCookies(res: Response, session: string, csrf: string) {
    res.cookie("session", session, {
        httpOnly: true,
        secure: cookieSecure,
        sameSite: "strict",
        path: "/api",
        maxAge: sessionLifetimeMs
    });
    res.cookie("csrf", csrf, {
        httpOnly: false,
        secure: cookieSecure,
        sameSite: "strict",
        path: "/",
        maxAge: sessionLifetimeMs
    });
}

async function insertSession(client: PoolClient, userId: string) {
    const session = createToken();
    const csrf = createToken();
    const expiresAt = new Date(Date.now() + sessionLifetimeMs);
    await client.query(
        `INSERT INTO sessions (token_hash, csrf_hash, user_id, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [hashToken(session), hashToken(csrf), userId, expiresAt]
    );
    return { session, csrf };
}

async function createSession(userId: string, res: Response) {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const tokens = await insertSession(client, userId);
        await client.query(
            `INSERT INTO audit_events (actor_id, action, entity_type, entity_id)
             VALUES ($1, 'auth.login', 'user', $1)`,
            [userId]
        );
        await client.query("COMMIT");
        setSessionCookies(res, tokens.session, tokens.csrf);
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

function publicUser(row: {
    id: string;
    email: string;
    full_name: string;
    role: string;
    patient_id: string | null;
}) {
    return {
        id: row.id,
        email: row.email,
        fullName: row.full_name,
        role: row.role,
        patientId: row.patient_id
    };
}

apiRouter.post("/auth/login", loginLimiter, async (req, res) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Enter a valid email and password" });
    }

    const email = parsed.data.email.toLowerCase();
    try {
        const result = await pool.query(
            `SELECT id, email, full_name, password_hash, role, patient_id, disabled_at
             FROM users WHERE email = $1`,
            [email]
        );
        const row = result.rows[0];
        const passwordHash = row?.password_hash ?? await dummyPasswordHash;
        const passwordMatches = await bcrypt.compare(parsed.data.password, passwordHash);
        const passwordOk = passwordMatches && row?.disabled_at === null;

        if (!passwordOk) {
            return res.status(401).json({ error: "Email or password is incorrect" });
        }

        await createSession(row.id, res);
        return res.json({ user: publicUser(row) });
    } catch {
        return res.status(500).json({ error: "Could not sign in" });
    }
});

apiRouter.post("/auth/accept-invitation", invitationLimiter, async (req, res) => {
    const parsed = AcceptInvitationSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Invitation or password is invalid" });
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await client.query(
            `SELECT id, email, full_name, role, patient_id
             FROM invitations
             WHERE token_hash = $1 AND used_at IS NULL
               AND expires_at > NOW()
             FOR UPDATE`,
            [hashToken(parsed.data.token)]
        );

        if (!result.rowCount) {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "Invitation is invalid or expired" });
        }

        const invitation = result.rows[0];
        const passwordHash = await bcrypt.hash(parsed.data.password, 12);
        const userId = randomUUID();
        const inserted = await client.query(
            `INSERT INTO users (id, email, full_name, password_hash, role, patient_id)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (email) DO NOTHING
             RETURNING id, email, full_name, role, patient_id`,
            [
                userId,
                invitation.email,
                invitation.full_name,
                passwordHash,
                invitation.role,
                invitation.patient_id
            ]
        );

        if (!inserted.rowCount) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: "An account already exists for this invitation" });
        }

        if (invitation.role === "patient") {
            await client.query(
                "UPDATE patients SET patient_user_id = $1 WHERE id = $2",
                [userId, invitation.patient_id]
            );
        }

        await client.query("UPDATE invitations SET used_at = NOW() WHERE id = $1", [invitation.id]);
        await client.query(
            `INSERT INTO audit_events (actor_id, action, entity_type, entity_id)
             VALUES ($1, 'auth.invitation_accepted', 'user', $1)`,
            [userId]
        );
        const tokens = await insertSession(client, userId);
        await client.query("COMMIT");

        setSessionCookies(res, tokens.session, tokens.csrf);
        return res.status(201).json({ user: publicUser(inserted.rows[0]) });
    } catch {
        await client.query("ROLLBACK");
        return res.status(500).json({ error: "Could not accept invitation" });
    } finally {
        client.release();
    }
});

apiRouter.use(requireAuth);

apiRouter.get("/auth/me", (req, res) => {
    return res.json({ user: req.user });
});

apiRouter.post("/auth/logout", async (req, res) => {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await client.query("DELETE FROM sessions WHERE token_hash = $1", [req.sessionTokenHash]);
        await client.query(
            `INSERT INTO audit_events (actor_id, action, entity_type, entity_id)
             VALUES ($1, 'auth.logout', 'user', $1)`,
            [req.user!.id]
        );
        await client.query("COMMIT");
        clearSessionCookies(res);
        return res.status(204).end();
    } catch {
        await client.query("ROLLBACK");
        return res.status(500).json({ error: "Could not sign out" });
    } finally {
        client.release();
    }
});

apiRouter.post("/admin/clinicians", requireRole("admin"), async (req, res) => {
    const parsed = InvitationSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Enter a valid clinician name and email" });
    }

    const token = createToken();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await client.query(
            `INSERT INTO invitations
             (email, full_name, role, token_hash, created_by, expires_at)
             VALUES ($1, $2, 'clinician', $3, $4, $5)
             RETURNING id`,
            [
                parsed.data.email.toLowerCase(),
                parsed.data.fullName,
                hashToken(token),
                req.user!.id,
                expiresAt
            ]
        );
        await client.query(
            `INSERT INTO audit_events (actor_id, action, entity_type, entity_id)
             VALUES ($1, 'invitation.created', 'invitation', $2)`,
            [req.user!.id, result.rows[0].id]
        );
        await client.query("COMMIT");
        return res.status(201).json({ token, expiresAt });
    } catch {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "Could not create invitation; check whether this email is already invited" });
    } finally {
        client.release();
    }
});

apiRouter.get("/patients", async (req, res) => {
    try {
        const result = req.user!.role === "patient"
            ? await pool.query(
                `SELECT id, name, age, gender, date_of_birth, version, updated_at
                 FROM patients WHERE patient_user_id = $1`,
                [req.user!.id]
            )
            : req.user!.role === "clinician"
                ? await pool.query(
                    `SELECT id, name, age, gender, date_of_birth, version, updated_at
                     FROM patients WHERE clinician_id = $1 ORDER BY name`,
                    [req.user!.id]
                )
                : { rows: [] };
        return res.json({
            patients: result.rows.map((row: Record<string, unknown>) => ({
                id: row.id,
                name: row.name,
                age: row.age,
                gender: row.gender,
                dateOfBirth: row.date_of_birth,
                version: row.version,
                updatedAt: row.updated_at
            }))
        });
    } catch {
        return res.status(500).json({ error: "Could not load patient records" });
    }
});

apiRouter.post("/patients", requireRole("clinician"), async (req, res) => {
    const parsed = PatientSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Enter a valid patient name, email, and age" });
    }

    const client = await pool.connect();
    const invitationToken = createToken();
    try {
        await client.query("BEGIN");
        const patientResult = await client.query(
            `INSERT INTO patients (name, age, clinician_id)
             VALUES ($1, $2, $3)
             RETURNING id, name, age, version, updated_at`,
            [parsed.data.name, parsed.data.age ?? null, req.user!.id]
        );
        const patient = patientResult.rows[0];
        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
        const inviteResult = await client.query(
            `INSERT INTO invitations
             (email, full_name, role, patient_id, token_hash, created_by, expires_at)
             VALUES ($1, $2, 'patient', $3, $4, $5, $6)
             RETURNING id`,
            [
                parsed.data.email.toLowerCase(),
                parsed.data.name,
                patient.id,
                hashToken(invitationToken),
                req.user!.id,
                expiresAt
            ]
        );
        await client.query(
            `INSERT INTO audit_events (actor_id, action, entity_type, entity_id)
             VALUES ($1, 'patient.created', 'patient', $2),
                    ($1, 'invitation.created', 'invitation', $3)`,
            [req.user!.id, patient.id, inviteResult.rows[0].id]
        );
        await client.query("COMMIT");
        return res.status(201).json({
            patient: {
                id: patient.id,
                name: patient.name,
                age: patient.age,
                version: patient.version,
                updatedAt: patient.updated_at
            },
            invitationToken,
            expiresAt
        });
    } catch {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "Could not create patient or invitation" });
    } finally {
        client.release();
    }
});

apiRouter.get("/patients/:patientId/vaccinations", async (req, res) => {
    try {
        const access = await pool.query(
            `SELECT p.id FROM patients p
             WHERE p.id = $1
               AND (( $2 = 'clinician' AND p.clinician_id = $3 )
                 OR ( $2 = 'patient' AND p.patient_user_id = $3 ))`,
            [req.params.patientId, req.user!.role, req.user!.id]
        );
        if (!access.rowCount) {
            return res.status(404).json({ error: "Patient record not found" });
        }

        const result = await pool.query(
            `SELECT id, vaccine_name, dose_number, administered_at
             FROM vaccinations WHERE patient_id = $1
             ORDER BY administered_at DESC NULLS LAST`,
            [req.params.patientId]
        );
        return res.json({
            vaccinations: result.rows.map((row: Record<string, unknown>) => ({
                id: row.id,
                vaccineName: row.vaccine_name,
                doseNumber: row.dose_number,
                administeredAt: row.administered_at
            }))
        });
    } catch {
        return res.status(500).json({ error: "Could not load vaccination records" });
    }
});

apiRouter.post(
    "/patients/:patientId/vaccinations",
    requireRole("clinician"),
    async (req, res) => {
        const parsed = VaccinationSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ error: "Enter a valid vaccine name and dose number" });
        }
        try {
            const access = await pool.query(
                "SELECT id FROM patients WHERE id = $1 AND clinician_id = $2",
                [req.params.patientId, req.user!.id]
            );
            if (!access.rowCount) {
                return res.status(404).json({ error: "Patient record not found" });
            }

            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                const result = await client.query(
                    `INSERT INTO vaccinations
                     (id, patient_id, vaccine_name, dose_number, administered_at)
                     VALUES ($1, $2, $3, $4, $5)
                     RETURNING id, vaccine_name, dose_number, administered_at`,
                    [
                        randomUUID(),
                        req.params.patientId,
                        parsed.data.vaccineName,
                        parsed.data.doseNumber,
                        parsed.data.administeredAt ?? new Date().toISOString()
                    ]
                );
                await client.query(
                    `INSERT INTO audit_events (actor_id, action, entity_type, entity_id)
                     VALUES ($1, 'vaccination.created', 'patient', $2)`,
                    [req.user!.id, req.params.patientId]
                );
                await client.query("COMMIT");
                return res.status(201).json({
                    vaccination: {
                        id: result.rows[0].id,
                        vaccineName: result.rows[0].vaccine_name,
                        doseNumber: result.rows[0].dose_number,
                        administeredAt: result.rows[0].administered_at
                    }
                });
            } catch (error) {
                await client.query("ROLLBACK");
                throw error;
            } finally {
                client.release();
            }
        } catch {
            return res.status(500).json({ error: "Could not save vaccination record" });
        }
    }
);

apiRouter.get("/patients/:patientId/messages", async (req, res) => {
    const patientId = req.params.patientId;
    try {
        const access = await pool.query(
            `SELECT p.id FROM patients p
             WHERE p.id = $1
               AND (( $2 = 'clinician' AND p.clinician_id = $3 )
                 OR ( $2 = 'patient' AND p.patient_user_id = $3 ))`,
            [patientId, req.user!.role, req.user!.id]
        );
        if (!access.rowCount) {
            return res.status(404).json({ error: "Patient or conversation not found" });
        }

        const result = await pool.query(
            `SELECT m.id, m.sender_id, m.ciphertext, m.iv, m.auth_tag,
                    m.created_at, u.full_name AS sender_name, u.role AS sender_role
             FROM messages m
             JOIN users u ON u.id = m.sender_id
             WHERE m.patient_id = $1
             ORDER BY m.created_at ASC
             LIMIT 200`,
            [patientId]
        );
        const messages = result.rows.map((row: Record<string, string>) => ({
            id: row.id,
            senderId: row.sender_id,
            senderName: row.sender_name,
            senderRole: row.sender_role,
            body: decryptMessage(row.ciphertext, row.iv, row.auth_tag),
            createdAt: row.created_at
        }));
        return res.json({ messages });
    } catch {
        return res.status(500).json({ error: "Could not load messages" });
    }
});

apiRouter.post(
    "/patients/:patientId/messages",
    messageLimiter,
    requireRole("clinician", "patient"),
    async (req, res) => {
        const parsed = MessageSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ error: "Messages must be 1–4000 characters" });
        }

        const patientId = req.params.patientId;
        try {
            const access = await pool.query(
                `SELECT p.id FROM patients p
                 WHERE p.id = $1
                   AND (( $2 = 'clinician' AND p.clinician_id = $3 )
                     OR ( $2 = 'patient' AND p.patient_user_id = $3 ))`,
                [patientId, req.user!.role, req.user!.id]
            );
            if (!access.rowCount) {
                return res.status(404).json({ error: "Patient or conversation not found" });
            }

            const encrypted = encryptMessage(parsed.data.body);
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                const inserted = await client.query(
                    `INSERT INTO messages
                     (patient_id, sender_id, ciphertext, iv, auth_tag)
                     VALUES ($1, $2, $3, $4, $5)
                     RETURNING id, created_at`,
                    [
                        patientId,
                        req.user!.id,
                        encrypted.ciphertext,
                        encrypted.iv,
                        encrypted.authTag
                    ]
                );
                await client.query(
                    `INSERT INTO audit_events (actor_id, action, entity_type, entity_id)
                     VALUES ($1, 'message.sent', 'patient', $2)`,
                    [req.user!.id, patientId]
                );
                await client.query("COMMIT");
                return res.status(201).json({
                    message: {
                        id: inserted.rows[0].id,
                        senderId: req.user!.id,
                        senderName: req.user!.fullName,
                        senderRole: req.user!.role,
                        body: parsed.data.body,
                        createdAt: inserted.rows[0].created_at
                    }
                });
            } catch (error) {
                await client.query("ROLLBACK");
                throw error;
            } finally {
                client.release();
            }
        } catch {
            return res.status(500).json({ error: "Could not send message" });
        }
    }
);
