import bcrypt from "bcryptjs";
import pg from "pg";

const { Pool } = pg;

export const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 10,
    ssl: process.env.DATABASE_SSL === "true"
        ? { rejectUnauthorized: true }
        : undefined
});

export async function initializeDatabase() {
    await pool.query("SELECT NOW()");

    const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
    const fullName = process.env.BOOTSTRAP_ADMIN_NAME?.trim();

    if (!email || !password || !fullName || password.length < 14) {
        throw new Error(
            "Set BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_NAME, and a 14+ character BOOTSTRAP_ADMIN_PASSWORD"
        );
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const administrator = await pool.query(
        `INSERT INTO users (email, full_name, password_hash, role)
         VALUES ($1, $2, $3, 'admin')
         ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
         WHERE users.role = 'admin'
         RETURNING id`,
        [email, fullName, passwordHash]
    );

    if (!administrator.rowCount) {
        throw new Error("Bootstrap administrator email is already assigned to a non-admin account");
    }

    console.log("PostgreSQL connected; bootstrap administrator is available");
}
