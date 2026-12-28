"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

/** Candidate self-registration — upsert by email (latest values win). */
export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<null | { updated: boolean }>(null);

  async function register() {
    setError("");
    if (!name.trim()) return setError("Please enter your name");
    if (!email.trim()) return setError("Please enter your email");

    setSaving(true);
    try {
      const res = await fetch("/api/exam/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, phone }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error || `Registration failed (HTTP ${res.status})`);
        return;
      }
      setDone({ updated: Boolean(json.updated) });
    } catch {
      setError("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  function goToLogin() {
    router.push(`/exam?email=${encodeURIComponent(email.trim())}`);
  }

  const inputCls =
    "w-full rounded border border-gray-300 bg-white px-3 py-2 text-sm text-black outline-none focus:border-blue-500";

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-3 py-5 sm:px-4 sm:py-8">
      <header className="mb-4 flex items-center justify-between sm:mb-6">
        <h1 className="text-lg font-bold text-gray-900 sm:text-xl">Online Examination</h1>
        <Link href="/exam" className="text-xs text-gray-500 hover:underline sm:text-sm">
          Candidate Login
        </Link>
      </header>

      <div className="mx-auto max-w-md rounded-lg border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
        {done ? (
          <div className="space-y-4 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-green-100 text-2xl">
              ✓
            </div>
            <h2 className="text-base font-semibold text-gray-900">
              {done.updated ? "Details updated!" : "Registered successfully!"}
            </h2>
            <p className="text-xs text-gray-500">
              {done.updated
                ? "Your latest details have been saved for this email."
                : "Your account is ready. Quizzes assigned to this email will appear when you log in."}
            </p>
            <button
              onClick={goToLogin}
              className="w-full rounded bg-blue-600 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            >
              Continue to Login →
            </button>
          </div>
        ) : (
          <>
            <h2 className="mb-1 text-base font-semibold text-gray-800">Candidate Registration</h2>
            <p className="mb-4 text-xs text-gray-500">
              Register with your details — if this email is already registered, the latest
              values you enter here will update your record.
            </p>
            <div className="space-y-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-600">Full Name</span>
                <input
                  className={inputCls}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoFocus
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-600">Email</span>
                <input
                  className={inputCls}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <span className="mt-1 block text-[11px] text-gray-400">
                  Your quizzes are assigned to this email.
                </span>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-600">Phone Number</span>
                <input
                  className={inputCls}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </label>
              {error && <p className="text-xs text-red-600">{error}</p>}
              <button
                onClick={register}
                disabled={saving}
                className="w-full rounded bg-blue-600 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {saving ? "Registering…" : "Register"}
              </button>
              <p className="pt-1 text-center text-xs text-gray-500">
                Already registered?{" "}
                <Link href="/exam" className="font-medium text-blue-600 hover:underline">
                  Log in here
                </Link>
              </p>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
