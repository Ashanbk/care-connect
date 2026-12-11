import {
    createCipheriv,
    createDecipheriv,
    createHash,
    randomBytes,
    timingSafeEqual
} from "node:crypto";

function getEncryptionKey(): Buffer {
    const value = process.env.MESSAGE_ENCRYPTION_KEY;
    if (!value) {
        throw new Error("MESSAGE_ENCRYPTION_KEY is required");
    }

    const key = Buffer.from(value, "base64");
    if (
        key.length !== 32 ||
        !/^[A-Za-z0-9+/]{43}=$/.test(value) ||
        key.toString("base64") !== value
    ) {
        throw new Error("MESSAGE_ENCRYPTION_KEY must be a base64-encoded 32-byte key");
    }
    return key;
}

export function assertEncryptionKey() {
    getEncryptionKey();
}

export function hashToken(value: string): string {
    return createHash("sha256").update(value).digest("hex");
}

export function createToken(): string {
    return randomBytes(32).toString("base64url");
}

export function safeEqual(left: string, right: string): boolean {
    const leftHash = createHash("sha256").update(left).digest();
    const rightHash = createHash("sha256").update(right).digest();
    return timingSafeEqual(leftHash, rightHash);
}

export function encryptMessage(plaintext: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
    const ciphertext = Buffer.concat([
        cipher.update(plaintext, "utf8"),
        cipher.final()
    ]);

    return {
        ciphertext: ciphertext.toString("base64"),
        iv: iv.toString("base64"),
        authTag: cipher.getAuthTag().toString("base64")
    };
}

export function decryptMessage(ciphertext: string, iv: string, authTag: string) {
    const decipher = createDecipheriv(
        "aes-256-gcm",
        getEncryptionKey(),
        Buffer.from(iv, "base64")
    );
    decipher.setAuthTag(Buffer.from(authTag, "base64"));
    return Buffer.concat([
        decipher.update(Buffer.from(ciphertext, "base64")),
        decipher.final()
    ]).toString("utf8");
}
