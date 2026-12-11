const test = require("node:test");
const assert = require("node:assert/strict");

const security = require("../dist/security.js");

test("message encryption round-trips with AES-GCM", () => {
    process.env.MESSAGE_ENCRYPTION_KEY = Buffer.from(
        "0123456789abcdef0123456789abcdef"
    ).toString("base64");

    const encrypted = security.encryptMessage("follow-up message");
    assert.notEqual(encrypted.ciphertext, "follow-up message");
    assert.equal(
        security.decryptMessage(encrypted.ciphertext, encrypted.iv, encrypted.authTag),
        "follow-up message"
    );
});

test("message authentication rejects tampered ciphertext", () => {
    process.env.MESSAGE_ENCRYPTION_KEY = Buffer.from(
        "0123456789abcdef0123456789abcdef"
    ).toString("base64");

    const encrypted = security.encryptMessage("private content");
    const altered = Buffer.from(encrypted.ciphertext, "base64");
    altered[0] ^= 1;
    assert.throws(() =>
        security.decryptMessage(altered.toString("base64"), encrypted.iv, encrypted.authTag)
    );
});

test("encryption key must be exactly 32 bytes", () => {
    process.env.MESSAGE_ENCRYPTION_KEY = Buffer.from("short").toString("base64");
    assert.throws(() => security.assertEncryptionKey(), /32-byte key/);
});
