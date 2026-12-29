"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import AssignQuizModal from "./AssignQuizModal";
import Pagination from "./Pagination";
import { useDebounce } from "@/hooks/useDebounce";
import { downloadCsv } from "@/lib/csv";
import { Candidate, Quiz } from "@/lib/types";

const PAGE_SIZE = 25;

/**
 * Candidates tab — the admin's candidate directory: add / edit / delete
 * candidates (name, email, phone) and assign quizzes to them.
 *
 * Server-paged: the search box hits `GET /api/candidates?page&pageSize&q`
 * (300ms debounce) so only the visible page is fetched — the ILIKE filter
 * runs in Postgres against the trigram indexes, not in the browser.
 */
export default function CandidatesTable({
  refreshToken,
  onChanged,
}: {
  refreshToken: number;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<Candidate[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [quizFilter, setQuizFilter] = useState(""); // "" | "none" | quiz id
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [modal, setModal] = useState<
    "add" | "upload" | { edit: Candidate } | { assign: Candidate } | null
  >(null);
  // Multi-select for bulk delete (ids accumulate across pages).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [, startTransition] = useTransition();

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const debouncedSearch = useDebounce(search, 300);

  // Full quiz list for the Assign Quiz modal (small table, legacy endpoint).
  useEffect(() => {
    let cancelled = false;
    fetch("/api/quizzes")
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        if (!cancelled && Array.isArray(json.quizzes)) setQuizzes(json.quizzes);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [refreshToken]);

  // Server-paged fetch — keyed on [page, debouncedSearch, refreshToken].
  useEffect(() => {
    let cancelled = false;
    // Defer the loading-flag flip to a microtask to satisfy the React 19
    // set-state-in-effect rule (synchronous setState inside an effect body
    // causes cascading renders).
    queueMicrotask(() => {
      if (cancelled) return;
      setLoading(true);
      setError(null);
    });
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("pageSize", String(PAGE_SIZE));
    if (debouncedSearch.trim()) params.set("q", debouncedSearch.trim());
    if (quizFilter === "none") params.set("unassigned", "1");
    else if (quizFilter) params.set("quiz", quizFilter);

    fetch(`/api/candidates?${params.toString()}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        if (cancelled) return;
        const fetchedTotal = Number(json.total ?? 0);
        const totalPages = Math.max(1, Math.ceil(fetchedTotal / PAGE_SIZE));
        // Clamp an out-of-range page (e.g. after a delete shrank the list).
        if (page > totalPages) {
          setPage(totalPages);
          return;
        }
        startTransition(() => {
          setRows(Array.isArray(json.rows) ? json.rows : []);
          setTotal(fetchedTotal);
        });
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, debouncedSearch, quizFilter, refreshToken, startTransition]);

  async function handleDelete(c: Candidate) {
    if (
      !confirm(
        `Delete candidate "${c.name}" (${c.email})?\n\nTheir quiz assignments are removed too. Their result records are kept.`
      )
    )
      return;
    // The API also removes their assignments + default-quiz revocations.
    await fetch("/api/candidates", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: c.id }),
    });
    onChanged();
  }

  async function handleDeleteSelected() {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    if (
      !confirm(
        `Delete ${ids.length} selected candidate${ids.length === 1 ? "" : "s"}?\n\n` +
          "Their quiz assignments are removed too. Their result records are kept."
      )
    )
      return;
    const res = await fetch("/api/candidates", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      alert(json?.error || `Delete failed (HTTP ${res.status})`);
      return;
    }
    setSelected(new Set());
    onChanged();
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const query = debouncedSearch.trim();
  const pageIds = rows.map((c) => c.id);
  const allOnPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select
          className="rounded border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-black outline-none focus:border-blue-500"
          value={quizFilter}
          onChange={(e) => {
            setQuizFilter(e.target.value);
            setPage(1); // new filter → back to the first page
          }}
        >
          <option value="">All candidates</option>
          <option value="none">Not assigned to any quiz</option>
          {quizzes.map((z) => (
            <option key={z.id} value={z.id}>
              Assigned: {z.quiz_name}
            </option>
          ))}
        </select>
        <input
          className="w-64 rounded border border-gray-300 bg-white px-3 py-1.5 text-sm text-black outline-none focus:border-blue-500"
          placeholder="Search candidates…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1); // new search → back to the first page
          }}
        />
        <span className="text-xs text-gray-500">
          {loading ? "Searching…" : `${total} candidate${total === 1 ? "" : "s"}`}
          {selected.size > 0 && (
            <span className="ml-1 font-semibold text-blue-600">· {selected.size} selected</span>
          )}
        </span>
        <div className="ml-auto flex gap-2">
          {selected.size > 0 && (
            <>
              <button
                onClick={() => setSelected(new Set())}
                className="rounded border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
              >
                Clear selection
              </button>
              <button
                onClick={handleDeleteSelected}
                className="rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
              >
                🗑 Delete Selected ({selected.size})
              </button>
            </>
          )}
          <button
            onClick={() => setModal("upload")}
            className="rounded bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700"
          >
            ⬆ Upload CSV
          </button>
          <button
            onClick={() => setModal("add")}
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            + Add Candidate
          </button>
        </div>
      </div>

      {error && (
        <p className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      <div className="overflow-x-auto rounded border border-gray-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <th className="w-10 px-3 py-2">
                <input
                  type="checkbox"
                  aria-label="Select all candidates on this page"
                  checked={allOnPageSelected}
                  onChange={(e) =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) pageIds.forEach((id) => next.add(id));
                      else pageIds.forEach((id) => next.delete(id));
                      return next;
                    })
                  }
                />
              </th>
              <th className="px-3 py-2">Candidate Name</th>
              <th className="px-3 py-2">Email</th>
              <th className="px-3 py-2">Phone Number</th>
              <th className="px-3 py-2">Added</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-sm text-gray-400">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-sm text-gray-400">
                  {query || quizFilter
                    ? "No candidates match your filters."
                    : "No candidates yet. Add one manually, or candidates are created automatically the first time they take an exam."}
                </td>
              </tr>
            )}
            {rows.map((c) => (
              <tr
                key={c.id}
                className={`border-b border-gray-100 text-gray-700 hover:bg-gray-50 ${
                  selected.has(c.id) ? "bg-blue-50/60" : ""
                }`}
              >
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label={`Select candidate: ${c.name}`}
                    checked={selected.has(c.id)}
                    onChange={() => toggleSelected(c.id)}
                  />
                </td>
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

      <Pagination
        page={page}
        totalPages={totalPages}
        total={total}
        unit="candidates"
        onPageChange={setPage}
      />

      {modal === "upload" && (
        <CandidatesUploadModal
          onClose={() => setModal(null)}
          onUploaded={() => {
            setModal(null);
            onChanged();
          }}
        />
      )}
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

const CANDIDATE_CSV_TEMPLATE = "name,email,phone\nShashikant Zarekar,shashikant@example.com,9876543210";

function downloadCandidateSample() {
  downloadCsv("candidates-sample.csv", [
    ["name", "email", "phone"],
    ["Shashikant Zarekar", "shashikant@example.com", "9876543210"],
    ["Priya Sharma", "priya.sharma@example.com", "9876500011"],
    ["Rahul Verma", "rahul.verma@example.com", ""],
  ]);
}

/** Bulk-upload candidates from pasted CSV or a CSV file — upsert by email. */
function CandidatesUploadModal({
  onClose,
  onUploaded,
}: {
  onClose: () => void;
  onUploaded: () => void;
}) {
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<{
    inserted: number;
    updated: number;
    skipped: number;
    total_parsed: number;
    errors: { row: number; reason: string }[];
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => setCsv(String(reader.result ?? ""));
    reader.readAsText(file);
  }

  async function upload() {
    setUploading(true);
    setError("");
    try {
      const res = await fetch("/api/candidates/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error || `Upload failed (HTTP ${res.status})`);
        return;
      }
      setResult(json);
      onUploaded();
    } catch {
      setError("Network error — please try again");
    } finally {
      setUploading(false);
    }
  }

  const inputCls =
    "w-full rounded border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-black outline-none focus:border-blue-500";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-lg bg-white shadow-xl">
        <div className="border-b border-gray-200 px-5 py-3 text-sm font-semibold text-gray-800">
          Upload Candidates (CSV)
        </div>
        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <div>
            <span className="mb-1 block text-xs font-medium text-gray-600">CSV file</span>
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".csv,text/csv"
                onChange={onFile}
                className="text-xs text-gray-600"
              />
              {fileName && <span className="truncate text-xs text-gray-500">{fileName}</span>}
            </div>
          </div>

          <button
            onClick={downloadCandidateSample}
            className="flex items-center gap-1.5 self-start rounded border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            ⬇ Download Sample CSV
          </button>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">
              …or paste CSV content
            </span>
            <textarea
              className={`${inputCls} font-mono text-xs`}
              rows={8}
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
              placeholder={CANDIDATE_CSV_TEMPLATE}
            />
          </label>

          <details className="rounded border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600">
            <summary className="cursor-pointer font-medium">Expected CSV format</summary>
            <p className="mt-2">
              Header (any order, case-insensitive):{" "}
              <code className="font-mono">name, email, phone</code>
            </p>
            <ul className="mt-1 list-inside list-disc space-y-0.5">
              <li>Upsert by email — new emails are inserted, existing ones updated</li>
              <li>The latest uploaded values win; a blank phone keeps the existing one</li>
              <li>Same email twice in the file? The later row wins</li>
            </ul>
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-gray-500">
              {CANDIDATE_CSV_TEMPLATE}
            </pre>
          </details>

          {error && <p className="text-xs text-red-600">{error}</p>}

          {result && (
            <div className="rounded border border-gray-200 bg-gray-50 px-3 py-2 text-xs">
              <p className="font-medium text-gray-700">
                ✅ Inserted {result.inserted} · Updated {result.updated}
                {result.skipped > 0 && ` · Skipped ${result.skipped}`} (of {result.total_parsed}{" "}
                parsed)
              </p>
              {result.errors.length > 0 && (
                <ul className="mt-1 max-h-32 list-inside list-disc space-y-0.5 overflow-y-auto text-red-600">
                  {result.errors.map((e, i) => (
                    <li key={i}>
                      {e.row ? `Row ${e.row}: ` : ""}
                      {e.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-gray-200 px-5 py-3">
          <button
            onClick={onClose}
            className="rounded border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
          >
            Close
          </button>
          <button
            onClick={upload}
            disabled={uploading || !csv.trim() || Boolean(result)}
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {uploading ? "Uploading…" : "Upload"}
          </button>
        </div>
      </div>
    </div>
  );
}
