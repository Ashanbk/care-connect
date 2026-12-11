# Care Connect

A Dockerized, local-only demonstration of clinician–patient follow-up, patient
records, vaccination tracking, and one-to-one messaging. It is designed for
synthetic data and development—not clinical care or production deployment.

## Run the demo

Requirements: Docker Desktop with Docker Compose and Node.js 22 or newer.

1. Double-click **Open Care Connect.cmd** in the project folder. Or run this
   from PowerShell in the repository root:

   ```powershell
   node scripts/start-local.mjs
   ```

   The launcher checks Docker, creates a git-ignored `.env` if needed, builds
   and starts the containers, waits for the app, and opens the browser. On the
   first launch it prints the initial admin password once; save it securely.
   The setup script will not overwrite an existing `.env`.

2. Sign in at [http://localhost:8080](http://localhost:8080) as
   `admin@example.test` using the generated password. The admin creates a
   clinician invitation. Share its one-time link privately
   with the clinician. After the clinician accepts, they can create an assigned
   patient record and issue a patient invitation. The patient and assigned
   clinician can then exchange messages; clinicians can also record
   vaccinations.

Invitation links expire after 24 hours and can be used once. They are shown
only to the account that created them; there is no email delivery integration.
Verify the intended recipient before sharing an invitation; the link itself is
a bearer credential.
The app refreshes conversations periodically; it is not an emergency alert
service.

To stop the containers without deleting the database:

```powershell
docker compose down
```

Database tables are initialized on first creation of the Docker database
`care-connect-db` volume. The earlier prototype's `vaccination-db` volume, if
present, is left untouched and is not imported.
Records created by the earlier offline prototype are not migrated into these
accounts; any old IndexedDB copy remains in that browser until cleared manually.

## Safeguards included in this demo

- Passwords are hashed with bcrypt; sessions use random opaque tokens in
  `HttpOnly`, `SameSite=Strict` cookies with an eight-hour expiry.
- State-changing authenticated requests require a session-bound CSRF token.
- Role checks and patient-to-clinician assignment checks are enforced by the
  API, not just the UI.
- Message bodies are encrypted in PostgreSQL with AES-256-GCM; integrity
  failures are rejected. The encryption key is generated into `.env`.
- Login, invitation acceptance, and message sending are rate-limited.
- Security headers, a restrictive UI content security policy, request-size
  limits, generic API errors, and audit events that the app account cannot
  update or delete are used.
- Docker exposes only the web service on the host loopback interface. The API
  and PostgreSQL are not host-published; the app database account has DML-only
  permissions. Container filesystems are read-only where practical.
- Invitation tokens are carried in URL fragments, not sent in HTTP requests or
  proxy access logs.

## Important limits

**Do not use real patient information or rely on this app for care.** This local
demo uses HTTP on loopback and has no TLS deployment, multi-factor
authentication, email verification/delivery, password recovery, end-to-end
encryption, key rotation/KMS, encrypted backups, retention/deletion workflow,
or independent audit-log protection. Profile and vaccination fields are not
application-encrypted at rest. Message encryption is performed by the server,
so this is not end-to-end encryption. The generated local secrets and
administrator account are not a production identity or key-management system.

There is no emergency monitoring, clinical decision support, automated
diagnosis, or treatment advice. The UI displays an urgent-care notice; it does
not replace clinician judgment or local emergency services.

Before any real-world use, a qualified security and healthcare-compliance team
must threat-model and review the system, select a compliant hosting and
identity setup for the applicable jurisdiction (including applicable Indian
privacy and health-data requirements if used in India), provide HTTPS/TLS and
secure backups, implement MFA and account recovery, decide encryption/key
management and retention, and validate clinical workflows and incident
response. This repository does not establish regulatory compliance.

## Development checks

```powershell
Set-Location server
npm.cmd ci
npm.cmd test
npm.cmd audit

Set-Location ..\client
npm.cmd ci
npm.cmd run build
npm.cmd audit
```
