import { useCallback, useEffect, useState, type FormEvent } from "react";
import "./style.css";

type User = {
    id: string;
    email: string;
    fullName: string;
    role: "admin" | "clinician" | "patient";
    patientId: string | null;
};

type Patient = {
    id: string;
    name: string;
    age: number | null;
};

type Message = {
    id: string;
    senderId: string;
    senderName: string;
    senderRole: User["role"];
    body: string;
    createdAt: string;
};

type Vaccination = {
    id: string;
    vaccineName: string;
    doseNumber: number;
    administeredAt: string | null;
};

const API_URL = import.meta.env.VITE_API_URL || "";

function csrfToken() {
    const cookie = document.cookie
        .split("; ")
        .find(value => value.startsWith("csrf="));
    return cookie ? decodeURIComponent(cookie.slice("csrf=".length)) : "";
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (init.body) {
        headers.set("Content-Type", "application/json");
    }
    if (init.method && init.method !== "GET") {
        headers.set("X-CSRF-Token", csrfToken());
    }

    const response = await fetch(`${API_URL}/api${path}`, {
        ...init,
        headers,
        credentials: "same-origin",
        cache: "no-store"
    });

    if (response.status === 204) {
        return undefined as T;
    }

    const data: unknown = await response.json();
    if (!response.ok) {
        const message =
            typeof data === "object" &&
            data !== null &&
            "error" in data &&
            typeof data.error === "string"
                ? data.error
                : "Request failed";
        throw new Error(message);
    }
    return data as T;
}

export default function App() {
    const [user, setUser] = useState<User | null>(null);
    const [patients, setPatients] = useState<Patient[]>([]);
    const [selectedPatient, setSelectedPatient] = useState<string>("");
    const [messages, setMessages] = useState<Message[]>([]);
    const [vaccinations, setVaccinations] = useState<Vaccination[]>([]);
    const [body, setBody] = useState("");
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [busy, setBusy] = useState(false);
    const [inviteToken, setInviteToken] = useState("");
    const [loginEmail, setLoginEmail] = useState("");
    const [loginPassword, setLoginPassword] = useState("");
    const [inviteEmail, setInviteEmail] = useState("");
    const [inviteName, setInviteName] = useState("");
    const [invitePassword, setInvitePassword] = useState("");
    const [patientEmail, setPatientEmail] = useState("");
    const [patientName, setPatientName] = useState("");
    const [patientAge, setPatientAge] = useState("");
    const [vaccineName, setVaccineName] = useState("");
    const [doseNumber, setDoseNumber] = useState("1");
    const [invitationLink, setInvitationLink] = useState("");

    const loadPatients = useCallback(async () => {
        const result = await api<{ patients: Patient[] }>("/patients");
        setPatients(result.patients);
        if (
            result.patients.length &&
            !result.patients.some(patient => patient.id === selectedPatient)
        ) {
            setSelectedPatient(result.patients[0].id);
        }
    }, [selectedPatient]);

    const loadConversation = useCallback(async (patientId: string) => {
        const [messageResult, vaccinationResult] = await Promise.all([
            api<{ messages: Message[] }>(`/patients/${patientId}/messages`),
            api<{ vaccinations: Vaccination[] }>(`/patients/${patientId}/vaccinations`)
        ]);
        setMessages(messageResult.messages);
        setVaccinations(vaccinationResult.vaccinations);
    }, []);

    useEffect(() => {
        let cancelled = false;
        api<{ user: User }>("/auth/me")
            .then(result => {
                if (!cancelled) {
                    setUser(result.user);
                    setError("");
                }
            })
            .catch(() => {
                if (!cancelled) setUser(null);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        const token = new URLSearchParams(window.location.hash.slice(1)).get("invite");
        if (token) {
            setInviteToken(token);
            window.history.replaceState({}, "", window.location.pathname);
        }
    }, []);

    useEffect(() => {
        if (!user) return;
        void loadPatients().catch(error => {
            setError(error instanceof Error ? error.message : "Could not load records");
        });
    }, [user, loadPatients]);

    useEffect(() => {
        if (!selectedPatient) {
            setMessages([]);
            setVaccinations([]);
            return;
        }

        let active = true;
        const refresh = () => {
            void loadConversation(selectedPatient).catch(error => {
                if (active) {
                    setError(error instanceof Error ? error.message : "Could not load conversation");
                }
            });
        };
        refresh();
        const interval = window.setInterval(refresh, 10000);
        return () => {
            active = false;
            window.clearInterval(interval);
        };
    }, [selectedPatient, loadConversation]);

    async function signIn(event: FormEvent) {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
            const result = await api<{ user: User }>("/auth/login", {
                method: "POST",
                body: JSON.stringify({ email: loginEmail, password: loginPassword })
            });
            setUser(result.user);
            setLoginPassword("");
        } catch (loginError) {
            setError(loginError instanceof Error ? loginError.message : "Sign-in failed");
        } finally {
            setBusy(false);
        }
    }

    async function acceptInvitation(event: FormEvent) {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
            const result = await api<{ user: User }>("/auth/accept-invitation", {
                method: "POST",
                body: JSON.stringify({ token: inviteToken, password: invitePassword })
            });
            setUser(result.user);
            setInvitePassword("");
            window.history.replaceState({}, "", window.location.pathname);
        } catch (acceptError) {
            setError(acceptError instanceof Error ? acceptError.message : "Could not accept invitation");
        } finally {
            setBusy(false);
        }
    }

    async function signOut() {
        setBusy(true);
        try {
            await api("/auth/logout", { method: "POST" });
            setUser(null);
            setPatients([]);
            setSelectedPatient("");
            setMessages([]);
            setVaccinations([]);
        } catch (logoutError) {
            setError(logoutError instanceof Error ? logoutError.message : "Could not sign out");
        } finally {
            setBusy(false);
        }
    }

    async function createClinicianInvitation(event: FormEvent) {
        event.preventDefault();
        setError("");
        setNotice("");
        try {
            const result = await api<{ token: string; expiresAt: string }>("/admin/clinicians", {
                method: "POST",
                body: JSON.stringify({ email: inviteEmail, fullName: inviteName })
            });
            setInvitationLink(
                `${window.location.origin}${window.location.pathname}#invite=${encodeURIComponent(result.token)}`
            );
            setNotice(`One-time invitation expires ${new Date(result.expiresAt).toLocaleString()}. Share it privately.`);
            setInviteEmail("");
            setInviteName("");
        } catch (inviteError) {
            setError(inviteError instanceof Error ? inviteError.message : "Could not create invitation");
        }
    }

    async function createPatient(event: FormEvent) {
        event.preventDefault();
        setError("");
        setNotice("");
        try {
            const result = await api<{
                patient: Patient;
                invitationToken: string;
                expiresAt: string;
            }>("/patients", {
                method: "POST",
                body: JSON.stringify({
                    email: patientEmail,
                    name: patientName,
                    age: patientAge === "" ? undefined : Number(patientAge)
                })
            });
            setInvitationLink(
                `${window.location.origin}${window.location.pathname}#invite=${encodeURIComponent(result.invitationToken)}`
            );
            setNotice(`Patient account invitation expires ${new Date(result.expiresAt).toLocaleString()}. Share it privately.`);
            setPatientEmail("");
            setPatientName("");
            setPatientAge("");
            await loadPatients();
            setSelectedPatient(result.patient.id);
        } catch (patientError) {
            setError(patientError instanceof Error ? patientError.message : "Could not create patient");
        }
    }

    async function sendMessage(event: FormEvent) {
        event.preventDefault();
        if (!selectedPatient) return;
        setError("");
        try {
            await api(`/patients/${selectedPatient}/messages`, {
                method: "POST",
                body: JSON.stringify({ body })
            });
            setBody("");
            await loadConversation(selectedPatient);
        } catch (messageError) {
            setError(messageError instanceof Error ? messageError.message : "Could not send message");
        }
    }

    async function addVaccination(event: FormEvent) {
        event.preventDefault();
        if (!selectedPatient) return;
        setError("");
        try {
            await api(`/patients/${selectedPatient}/vaccinations`, {
                method: "POST",
                body: JSON.stringify({
                    vaccineName,
                    doseNumber: Number(doseNumber),
                    administeredAt: new Date().toISOString()
                })
            });
            setVaccineName("");
            await loadConversation(selectedPatient);
        } catch (vaccinationError) {
            setError(vaccinationError instanceof Error ? vaccinationError.message : "Could not save vaccination");
        }
    }

    if (!user) {
        return (
            <main className="auth-page">
                <header className="app-header">
                    <h1>Care Connect</h1>
                    <p>Private patient follow-up demo</p>
                </header>
                <p className="safety-notice">
                    Demo only: use synthetic data. This service is not monitored for emergencies and does not provide medical advice.
                </p>
                {error && <p className="error" role="alert">{error}</p>}
                {inviteToken ? (
                    <section className="panel">
                        <h2>Accept invitation</h2>
                        <form onSubmit={acceptInvitation}>
                            <label>Set a password (14 characters minimum)
                                <input
                                    type="password"
                                    autoComplete="new-password"
                                    minLength={14}
                                    maxLength={128}
                                    value={invitePassword}
                                    onChange={event => setInvitePassword(event.target.value)}
                                    required
                                />
                            </label>
                            <button disabled={busy}>{busy ? "Creating account..." : "Create account"}</button>
                        </form>
                        <button className="link-button" onClick={() => {
                            setInviteToken("");
                            window.history.replaceState({}, "", window.location.pathname);
                        }}>Back to sign in</button>
                    </section>
                ) : (
                    <section className="panel">
                        <h2>Sign in</h2>
                        <form onSubmit={signIn}>
                            <label>Email
                                <input
                                    type="email"
                                    autoComplete="username"
                                    maxLength={254}
                                    value={loginEmail}
                                    onChange={event => setLoginEmail(event.target.value)}
                                    required
                                />
                            </label>
                            <label>Password
                                <input
                                    type="password"
                                    autoComplete="current-password"
                                    maxLength={128}
                                    value={loginPassword}
                                    onChange={event => setLoginPassword(event.target.value)}
                                    required
                                />
                            </label>
                            <button disabled={busy}>{busy ? "Signing in..." : "Sign in"}</button>
                        </form>
                    </section>
                )}
            </main>
        );
    }

    return (
        <main className="dashboard">
            <header className="app-header">
                <div>
                    <h1>Care Connect</h1>
                    <p>{user.fullName} · {user.role}</p>
                </div>
                <button className="secondary-button" onClick={signOut} disabled={busy}>Sign out</button>
            </header>
            <p className="safety-notice">
                Demo only. Messages are not monitored continuously. For urgent concerns, contact local emergency services.
            </p>
            {error && <p className="error" role="alert">{error}</p>}
            {notice && <p className="notice" role="status">{notice}</p>}

            {user.role === "admin" && (
                <section className="panel">
                    <h2>Invite clinician</h2>
                    <form className="inline-form" onSubmit={createClinicianInvitation}>
                        <label>Clinician name
                            <input value={inviteName} maxLength={120} onChange={event => setInviteName(event.target.value)} required />
                        </label>
                        <label>Clinician email
                            <input type="email" value={inviteEmail} maxLength={254} onChange={event => setInviteEmail(event.target.value)} required />
                        </label>
                        <button>Create one-time invitation</button>
                    </form>
                    {invitationLink && <InvitationBox link={invitationLink} />}
                </section>
            )}

            {user.role === "clinician" && (
                <section className="panel">
                    <h2>Register patient and invite them</h2>
                    <form className="inline-form" onSubmit={createPatient}>
                        <label>Patient name
                            <input value={patientName} maxLength={120} onChange={event => setPatientName(event.target.value)} required />
                        </label>
                        <label>Patient email
                            <input type="email" value={patientEmail} maxLength={254} onChange={event => setPatientEmail(event.target.value)} required />
                        </label>
                        <label>Age
                            <input type="number" min="0" max="130" step="1" value={patientAge} onChange={event => setPatientAge(event.target.value)} />
                        </label>
                        <button>Create patient invitation</button>
                    </form>
                    {invitationLink && <InvitationBox link={invitationLink} />}
                </section>
            )}

            {(user.role === "clinician" || user.role === "patient") && (
                <section className="panel">
                    <h2>{user.role === "patient" ? "Your care team" : "Assigned patients"}</h2>
                    {patients.length ? (
                        <label className="patient-picker">Conversation
                            <select
                                value={selectedPatient}
                                onChange={event => setSelectedPatient(event.target.value)}
                            >
                                {patients.map(patient => (
                                    <option key={patient.id} value={patient.id}>
                                        {patient.name}{patient.age === null ? "" : ` · age ${patient.age}`}
                                    </option>
                                ))}
                            </select>
                        </label>
                    ) : (
                        <p>{user.role === "patient" ? "No patient record is linked to this account." : "No patients have been assigned yet."}</p>
                    )}
                </section>
            )}

            {selectedPatient && (
                <div className="content-grid">
                    <section className="panel conversation">
                        <h2>Secure messages</h2>
                        <p className="muted">Messages are encrypted in storage and available only to the assigned clinician and patient. This is not end-to-end encryption.</p>
                        <div className="message-list" aria-live="polite">
                            {messages.map(message => (
                                <article className={message.senderId === user.id ? "message own-message" : "message"} key={message.id}>
                                    <strong>{message.senderName} · {message.senderRole}</strong>
                                    <p>{message.body}</p>
                                    <time>{new Date(message.createdAt).toLocaleString()}</time>
                                </article>
                            ))}
                            {!messages.length && <p>No messages yet.</p>}
                        </div>
                        <form onSubmit={sendMessage}>
                            <label htmlFor="message-body">Message (maximum 4000 characters)</label>
                            <textarea
                                id="message-body"
                                value={body}
                                maxLength={4000}
                                rows={4}
                                onChange={event => setBody(event.target.value)}
                                required
                            />
                            <button disabled={!body.trim()}>Send message</button>
                        </form>
                    </section>
                    <section className="panel">
                        <h2>Vaccinations</h2>
                        <ul className="vaccination-list">
                            {vaccinations.map(vaccination => (
                                <li key={vaccination.id}>
                                    <strong>{vaccination.vaccineName}</strong>
                                    <span>Dose {vaccination.doseNumber}</span>
                                    <time>{vaccination.administeredAt ? new Date(vaccination.administeredAt).toLocaleDateString() : "Date not recorded"}</time>
                                </li>
                            ))}
                        </ul>
                        {!vaccinations.length && <p>No vaccination records.</p>}
                        {user.role === "clinician" && (
                            <form onSubmit={addVaccination}>
                                <label>Vaccine
                                    <input value={vaccineName} maxLength={120} onChange={event => setVaccineName(event.target.value)} required />
                                </label>
                                <label>Dose number
                                    <input type="number" value={doseNumber} min="1" max="20" onChange={event => setDoseNumber(event.target.value)} required />
                                </label>
                                <button>Add vaccination record</button>
                            </form>
                        )}
                    </section>
                </div>
            )}
        </main>
    );
}

function InvitationBox({ link }: { link: string }) {
    return (
        <div className="invitation-box">
            <p>Share this one-time link privately. Anyone who receives it can claim the invitation.</p>
            <input aria-label="One-time invitation link" readOnly value={link} onFocus={event => event.currentTarget.select()} />
            <button type="button" onClick={() => void navigator.clipboard.writeText(link)}>Copy invitation link</button>
        </div>
    );
}
