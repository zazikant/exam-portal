"use client";

import { useRef, useState } from "react";
import { downloadCsv } from "@/lib/csv";
import { Quiz } from "@/lib/types";

const TEMPLATE =
  "question,option_1,option_2,option_3,option_4,correct_option,difficulty,total_marks\n" +
  '"What is 2 + 2?","3","4","5","6",2,Easy,1';

function downloadQuestionSample() {
  downloadCsv("questions-sample.csv", [
    ["question", "option_1", "option_2", "option_3", "option_4", "correct_option", "difficulty", "total_marks"],
    ["What is 2 + 2?", "3", "4", "5", "6", "B", "Easy", "1"],
    ["Which gas do plants absorb from the atmosphere?", "Oxygen", "Nitrogen", "Carbon dioxide", "Hydrogen", "C", "Medium", "1"],
    ["What is the capital of India?", "Mumbai", "New Delhi", "Kolkata", "Chennai", "B", "Easy", "1"],
  ]);
}

interface BulkResult {
  inserted: number;
  skipped: number;
  total_parsed: number;
  errors: { row: number; reason: string }[];
}

/** Bulk-upload questions for a quiz from pasted CSV text or a CSV file. */
export default function QuestionsUploadModal({
  quizzes,
  initialQuizId,
  onClose,
  onUploaded,
}: {
  quizzes: Quiz[];
  initialQuizId?: string;
  onClose: () => void;
  onUploaded: () => void;
}) {
  const [quizId, setQuizId] = useState(initialQuizId ?? quizzes[0]?.id ?? "");
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<BulkResult | null>(null);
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
      const res = await fetch("/api/questions/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quiz_id: quizId, csv }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error || `Upload failed (HTTP ${res.status})`);
        return;
      }
      setResult(json as BulkResult);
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
          Upload Questions (CSV)
        </div>
        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Upload into quiz</span>
            <select className={inputCls} value={quizId} onChange={(e) => setQuizId(e.target.value)}>
              {quizzes.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.quiz_name}
                </option>
              ))}
            </select>
          </label>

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
            onClick={downloadQuestionSample}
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
              rows={7}
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
              placeholder={TEMPLATE}
            />
          </label>

          <details className="rounded border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600">
            <summary className="cursor-pointer font-medium">Expected CSV format</summary>
            <p className="mt-2">
              Header (any column order, case-insensitive):{" "}
              <code className="font-mono">question, option_1 … option_8, correct_option, difficulty, total_marks</code>
            </p>
            <ul className="mt-1 list-inside list-disc space-y-0.5">
              <li>
                <code className="font-mono">correct_option</code> — number 1-8 or letter A-H
              </li>
              <li>
                <code className="font-mono">difficulty</code> — Easy / Medium / Hard (default Medium)
              </li>
              <li>
                <code className="font-mono">total_marks</code> — default 1 (per-question timing
                comes from the global difficulty settings)
              </li>
            </ul>
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-gray-500">
              {TEMPLATE}
            </pre>
          </details>

          {error && <p className="text-xs text-red-600">{error}</p>}

          {result && (
            <div className="rounded border border-gray-200 bg-gray-50 px-3 py-2 text-xs">
              <p className="font-medium text-gray-700">
                ✅ Inserted {result.inserted} / {result.total_parsed} question
                {result.total_parsed === 1 ? "" : "s"}
                {result.skipped > 0 && ` — ${result.skipped} skipped`}
              </p>
              {result.errors.length > 0 && (
                <ul className="mt-1 max-h-32 list-inside list-disc space-y-0.5 overflow-y-auto text-red-600">
                  {result.errors.map((e, i) => (
                    <li key={i}>
                      Row {e.row}: {e.reason}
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
            disabled={uploading || !csv.trim() || !quizId || Boolean(result)}
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {uploading ? "Uploading…" : "Upload"}
          </button>
        </div>
      </div>
    </div>
  );
}
