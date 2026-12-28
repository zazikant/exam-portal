"use client";

import { useEffect, useState } from "react";
import AssignQuizModal from "./AssignQuizModal";
import { Quiz } from "@/lib/types";

export interface Candidate {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  created_at?: string;
  updated_at?: string;
}

/**
 * Candidates tab — the admin's candidate directory: add / edit / delete
 * candidates (name, email, phone) and assign quizzes to them.
 */
export default function CandidatesTable({
  refreshToken,
  onChanged,
}: {
  refreshToken: number;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<Candidate[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<"add" | { edit: Candidate } | { assign: Candidate } | null>(
    null
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [cRes, zRes] = await Promise.all([
          fetch("/api/candidates"),
          fetch("/api/quizzes"),
        ]);
        const cJson = await cRes.json();
        const zJson = await zRes.json();
        if (!cancelled) {
          setRows(Array.isArray(cJson.candidates) ? cJson.candidates : []);
          setQuizzes(Array.isArray(zJson.quizzes) ? zJson.quizzes : []);
          setLoading(false);
        }
      } catch {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshToken]);

  async function handleDelete(c: Candidate) {
    const hasAssignments = false; // assignments are listed in the section below
    if (
      !confirm(
        `Delete candidate "${c.name}" (${c.email})?${hasAssignments ? "" : "\n\nTheir result records are kept."}`
      )
    )
      return;
    // Also remove their quiz assignments so the email no longer matches anything.
    await fetch("/api/assignments", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: c.email }),
    }).catch(() => {});
    await fetch("/api/candidates", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: c.id }),
    });
    onChanged();
  }

  const query = search.trim().toLowerCase();
  const filtered = query
    ? rows.filter((r) =>
        [r.name, r.email, r.phone ?? ""].join(" ").toLowerCase().includes(query)
      )
    : rows;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          className="w-64 rounded border border-gray-300 bg-white px-3 py-1.5 text-sm text-black outline-none focus:border-blue-500"
          placeholder="Search candidates…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="text-xs text-gray-500">
          {filtered.length} candidate{filtered.length === 1 ? "" : "s"}
        </span>
        <button
          onClick={() => setModal("add")}
          className="ml-auto rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
        >
          + Add Candidate
        </button>
      </div>

      <div className="overflow-x-auto rounded border border-gray-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <th className="px-3 py-2">Candidate Name</th>
              <th className="px-3 py-2">Email</th>
              <th className="px-3 py-2">Phone Number</th>
              <th className="px-3 py-2">Added</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-sm text-gray-400">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-sm text-gray-400">
                  {query
                    ? "No candidates match your search."
                    : "No candidates yet. Add one manually, or candidates are created automatically the first time they take an exam."}
                </td>
              </tr>
            )}
            {!loading &&
              filtered.map((c) => (
                <tr key={c.id} className="border-b border-gray-100 text-gray-700 hover:bg-gray-50">
                  <td className="px-3 py-2 font-medium text-gray-900">{c.name}</td>
                  <td className="px-3 py-2">{c.email}</td>
                  <td className="px-3 py-2">{c.phone ?? "—"}</td>
                  <td className="px-3 py-2 text-xs text-gray-500">
                    {c.created_at ? new Date(c.created_at).toLocaleDateString() : "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    <button
                      onClick={() => setModal({ assign: c })}
                      className="mr-3 text-xs font-medium text-blue-600 hover:underline"
                    >
                      Assign Quiz
                    </button>
                    <button
                      onClick={() => setModal({ edit: c })}
                      className="mr-3 text-xs font-medium text-gray-600 hover:underline"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => handleDelete(c)}
                      className="text-xs font-medium text-red-600 hover:underline"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {modal === "add" && (
        <CandidateModal
          initial={null}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            onChanged();
          }}
        />
      )}
      {modal && typeof modal === "object" && "edit" in modal && (
        <CandidateModal
          initial={modal.edit}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            onChanged();
          }}
        />
      )}
      {modal && typeof modal === "object" && "assign" in modal && (
        <AssignQuizModal
          quizzes={quizzes}
          initialEmail={modal.assign.email}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
}

/** Add/Edit candidate modal — name, email, phone. */
function CandidateModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: Candidate | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/candidates", {
        method: initial ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: initial?.id, name, email, phone }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error || `Save failed (HTTP ${res.status})`);
        return;
      }
      onSaved();
    } catch {
      setError("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  const inputCls =
    "w-full rounded border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-black outline-none focus:border-blue-500";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-lg bg-white shadow-xl">
        <div className="border-b border-gray-200 px-5 py-3 text-sm font-semibold text-gray-800">
          {initial ? "Edit Candidate" : "Add Candidate"}
        </div>
        <div className="space-y-4 px-5 py-4">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Candidate Name</span>
            <input
              className={inputCls}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">
              Email (used to assign quizzes)
            </span>
            <input
              className={inputCls}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Phone Number</span>
            <input className={inputCls} value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          {error && <p className="text-xs text-red-600">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-gray-200 px-5 py-3">
          <button
            onClick={onClose}
            className="rounded border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save Candidate"}
          </button>
        </div>
      </div>
    </div>
  );
}
