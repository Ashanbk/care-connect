# Demo architecture and security boundaries

## Request path

The browser talks to the Nginx web container on `127.0.0.1:8080`. Nginx
forwards `/api/` requests over a private Docker network to the Express API.
PostgreSQL is also on that private network and has no published host port.
Compose deliberately binds the only published port to loopback and hardcodes
the application into local demo mode.

## Identity and record access

- A bootstrap administrator is created from generated local environment
  secrets.
- Administrators issue clinician invitations; clinicians create patient
  records and issue the corresponding patient invitations.
- Invitation secrets are random, stored as hashes, one-use, and expire after
  24 hours. Delivery is manual and must use a private channel.
- Passwords are bcrypt hashes. Sessions are random opaque cookies stored as
  hashes in the database, expire after eight hours, and can be explicitly
  revoked by logout.
- Mutating authenticated API requests require a CSRF cookie/header pair whose
  hash is bound to the session. Cookies are `SameSite=Strict`.
- Patient record and message queries constrain access to the assigned clinician
  or linked patient account. API role checks remain authoritative.
- The runtime database account cannot update or delete audit events; database
  administrators remain outside that application-level protection boundary.

## Message handling

The API encrypts each message body with AES-256-GCM before writing it to the
database, using a fresh nonce and authentication tag. The key is supplied via
the local `.env`, never stored in the database. The API decrypts message bodies
for authorized conversation reads. This is server-side encryption, not
end-to-end encryption. Patient profile and vaccination data are not encrypted
at the application layer.

## Deployment boundary

The provided Compose setup is for a single-machine synthetic-data demo. It
serves HTTP only on loopback. `APP_ENV=production` requires secure cookies in
the API, but the Compose stack does not provide production TLS termination.
A production deployment needs an independently configured and reviewed TLS
proxy, secure cookie settings, secrets/KMS, protected database and backups,
MFA, account recovery, retention/deletion controls, monitoring, and an
appropriate jurisdiction-specific compliance review.

The unauthenticated offline sync handler and its client-side IndexedDB queue
have been removed because they did not enforce account and patient assignment.
Existing records from an earlier version of this prototype are not migrated to
the new account model; data previously stored in browser IndexedDB is not
automatically erased by this update.
