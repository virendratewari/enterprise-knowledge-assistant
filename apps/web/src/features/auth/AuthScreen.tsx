import type { WorkspaceOrganizationOption } from "@eka/shared";
import {
  AlertCircle,
  Building2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
  User,
  UserPlus,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../app/AuthContext";
import type { AuthRoutePath } from "../../hooks/useRouteNavigation";
import { fetchWorkspaceContext } from "../../services/authApi";

interface AuthScreenProps {
  mode: AuthRoutePath;
  onSwitchMode: (nextMode: AuthRoutePath) => void;
  onAuthenticated: () => void;
}

export function AuthScreen({ mode, onSwitchMode, onAuthenticated }: AuthScreenProps) {
  const { authNotice, clearAuthNotice, login, register, loginWithDevPersona } = useAuth();
  const isRegister = mode === "/register";

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [devOrgs, setDevOrgs] = useState<WorkspaceOrganizationOption[]>([]);
  const [devBusyKey, setDevBusyKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    void fetchWorkspaceContext(controller.signal)
      .then((data) => {
        if (active) {
          setDevOrgs(data.organizations);
        }
      })
      .catch(() => {
        // Endpoint is disabled in production; ignore cleanly
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  function switchTab(next: AuthRoutePath) {
    setErrorMessage(null);
    clearAuthNotice();
    onSwitchMode(next);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    setErrorMessage(null);
    clearAuthNotice();

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setErrorMessage("Please enter your work email address.");
      return;
    }

    if (isRegister) {
      if (name.trim().length < 2) {
        setErrorMessage("Full name must be at least 2 characters.");
        return;
      }
      if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
        setErrorMessage("Password must be at least 8 characters with a letter and a number.");
        return;
      }
      if (password !== confirmPassword) {
        setErrorMessage("Passwords do not match.");
        return;
      }
    } else if (!password) {
      setErrorMessage("Please enter your password.");
      return;
    }

    setSubmitting(true);
    try {
      if (isRegister) {
        await register({
          name: name.trim(),
          email: trimmedEmail,
          password,
          ...(organizationName.trim() ? { organizationName: organizationName.trim() } : {}),
        });
      } else {
        await login({
          email: trimmedEmail,
          password,
        });
      }
      onAuthenticated();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDevPersona(organizationId: string, userId: string) {
    const key = `${organizationId}:${userId}`;
    setDevBusyKey(key);
    setErrorMessage(null);
    clearAuthNotice();
    try {
      await loginWithDevPersona({
        userId,
        organizationId,
        organizations: devOrgs,
      });
      onAuthenticated();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Dev persona login failed");
    } finally {
      setDevBusyKey(null);
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#0b0e17] px-4 py-10 text-slate-100">
      <div className="mx-auto w-full max-w-md space-y-6">
        {/* Brand Header */}
        <div className="text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#5b6cfa] to-[#7c3aed] text-white shadow-lg shadow-indigo-500/25">
            <Sparkles className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-slate-100">
            AI Internal Knowledge
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Enterprise multi-tenant RAG workspace with RBAC &amp; citation grounding
          </p>
        </div>

        {/* Auth Card */}
        <section
          aria-label={isRegister ? "Create workspace account" : "Sign in"}
          className="rounded-2xl border border-white/10 bg-[#121726] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.55)]"
        >
          {/* Mode Tabs */}
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/8 bg-[#0b0e17] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!isRegister}
              onClick={() => switchTab("/login")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                !isRegister
                  ? "bg-gradient-to-r from-[#5b6cfa] to-[#6e56cf] text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isRegister}
              onClick={() => switchTab("/register")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                isRegister
                  ? "bg-gradient-to-r from-[#5b6cfa] to-[#6e56cf] text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <UserPlus className="h-3.5 w-3.5" />
              Create Account
            </button>
          </div>

          {authNotice && (
            <div
              role="status"
              className="mt-4 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
            >
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <span>{authNotice}</span>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{errorMessage}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
            {isRegister && (
              <div>
                <label
                  htmlFor="auth-name"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Full Name
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Morgan"
                    className="w-full rounded-xl border border-white/10 bg-[#0b0e17] py-2.5 pr-3 pl-9 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Work Email
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full rounded-xl border border-white/10 bg-[#0b0e17] py-2.5 pr-3 pl-9 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
                />
              </div>
            </div>

            {isRegister && (
              <div>
                <label
                  htmlFor="auth-org-name"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Organization / Workspace Name <span className="text-slate-500">(optional)</span>
                </label>
                <div className="relative">
                  <Building2 className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    id="auth-org-name"
                    type="text"
                    value={organizationName}
                    onChange={(e) => setOrganizationName(e.target.value)}
                    placeholder="Engineering Docs Workspace"
                    className="w-full rounded-xl border border-white/10 bg-[#0b0e17] py-2.5 pr-3 pl-9 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="auth-password"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  id="auth-password"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete={isRegister ? "new-password" : "current-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isRegister ? "At least 8 chars, letter + number" : "Enter password"}
                  className="w-full rounded-xl border border-white/10 bg-[#0b0e17] py-2.5 pr-10 pl-9 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {isRegister && (
              <div>
                <label
                  htmlFor="auth-confirm-password"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    id="auth-confirm-password"
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full rounded-xl border border-white/10 bg-[#0b0e17] py-2.5 pr-3 pl-9 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#5b6cfa] to-[#6e56cf] px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-indigo-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {isRegister ? "Creating workspace..." : "Signing in..."}
                </>
              ) : isRegister ? (
                "Create Workspace & Sign In"
              ) : (
                "Sign In"
              )}
            </button>
          </form>
        </section>

        {/* Development Quick Persona Switcher (hidden automatically when workspace/context disabled) */}
        {devOrgs.length > 0 && (
          <section
            aria-label="Development quick workspace access"
            className="rounded-2xl border border-white/10 bg-[#121726]/80 p-4"
          >
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-300">Local Dev Quick Access</p>
              <span className="rounded-full border border-indigo-400/30 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-200">
                Non-Production
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              Enter a seeded workspace account directly when running locally.
            </p>
            <div className="mt-3 space-y-2">
              {devOrgs.slice(0, 2).map((org) => (
                <div
                  key={org.organizationId}
                  className="rounded-xl border border-white/8 bg-[#0b0e17] p-2.5"
                >
                  <p className="text-[11px] font-semibold text-slate-300">{org.name}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {org.members.slice(0, 3).map((member) => {
                      const key = `${org.organizationId}:${member.userId}`;
                      const busy = devBusyKey === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          disabled={devBusyKey !== null}
                          onClick={() => void handleDevPersona(org.organizationId, member.userId)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#121726] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-indigo-400/40 hover:text-white disabled:opacity-50"
                        >
                          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                          <span>{member.name}</span>
                          <span className="rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-indigo-300">
                            {member.roles[0] ?? "MEMBER"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
