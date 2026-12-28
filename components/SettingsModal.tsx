"use client";

import { useEffect, useState } from "react";
import { AppSettings } from "@/lib/types";

/** Global difficulty timings — seconds per question by Easy / Medium / Hard. */
export default function SettingsModal({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [easy, setEasy] = useState("45");
  const [medium, setMedium] = useState("60");
  const [hard, setHard] = useState("90");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Load current values.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/settings");
        const json = await res.json();
        if (!cancelled && res.ok && json.settings) {
          const s = json.settings as AppSettings;
          setEasy(String(s.easy_seconds));
          setMedium(String(s.medium_seconds));
          setHard(String(s.hard_seconds));
        }
      } catch {
        /* keep defaults */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function save() {
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          easy_seconds: Number(easy),
          medium_seconds: Number(medium),
          hard_seconds: Number(hard),
        }),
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
          Difficulty Timings (Global)
        </div>
        <div className="space-y-4 px-5 py-4">
          <p className="text-xs text-gray-500">
            Seconds allotted per question based on its difficulty — used for both the
            per-question countdown and the total exam time. Applies to all quizzes.
          </p>
          <div className="grid grid-cols-3 gap-4">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Easy (s)</span>
              <input
                className={inputCls}
                type="number"
                min={5}
                max={3600}
                value={easy}
                disabled={loading}
                onChange={(e) => setEasy(e.target.value)}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Medium (s)</span>
              <input
                className={inputCls}
                type="number"
                min={5}
                max={3600}
                value={medium}
                disabled={loading}
                onChange={(e) => setMedium(e.target.value)}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Hard (s)</span>
              <input
                className={inputCls}
                type="number"
                min={5}
                max={3600}
                value={hard}
                disabled={loading}
                onChange={(e) => setHard(e.target.value)}
              />
            </label>
          </div>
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
            disabled={saving || loading}
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save Settings"}
          </button>
        </div>
      </div>
    </div>
  );
}
