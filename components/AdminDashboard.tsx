"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import CandidatesTable from "@/components/CandidatesTable";
import AssignmentsTable from "@/components/AssignmentsTable";
import ResultsTable from "@/components/ResultsTable";
import QuizzesTable from "@/components/QuizzesTable";
import QuestionsTable from "@/components/QuestionsTable";
import SettingsModal from "@/components/SettingsModal";

type TabKey = "candidates" | "quizzes" | "questions";

const TABS: { key: TabKey; label: string }[] = [
  { key: "candidates", label: "Candidates" },
  { key: "quizzes", label: "Quizzes" },
  { key: "questions", label: "Question Bank" },
];

export default function AdminDashboard() {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>("candidates");
  // Bumped after every mutation — triggers the active table to refetch.
  const [dataVersion, setDataVersion] = useState(0);
  const [showSettings, setShowSettings] = useState(false);

  async function logout() {
    await fetch("/api/auth", { method: "DELETE" }).catch(() => {});
    router.replace("/login");
    router.refresh();
  }

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Exam Portal — Admin Backend</h1>
          <p className="text-sm text-gray-500">
            Manage candidates, quizzes and the question bank.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowSettings(true)}
            className="rounded border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            title="Global Easy / Medium / Hard seconds per question"
          >
            ⚙ Difficulty Timings
          </button>
          <Link
            href="/exam"
            className="rounded bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-700"
          >
            Candidate Portal →
          </Link>
          <button
            onClick={logout}
            className="rounded border border-red-200 bg-red-50 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-100"
          >
            Log out
          </button>
        </div>
      </header>

      <nav className="mb-4 flex gap-1 border-b border-gray-200">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
              tab === t.key
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-gray-500 hover:text-gray-700"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {tab === "candidates" && (
        <div className="space-y-8">
          <section>
            <h2 className="mb-2 text-sm font-semibold text-gray-700">Candidates</h2>
            <p className="mb-3 text-xs text-gray-500">
              Add candidates (name, email, phone) and edit their details. Candidates can also
              register themselves on the exam portal&apos;s Register page — re-registering with
              the same email updates their details.
            </p>
            <CandidatesTable
              refreshToken={dataVersion}
              onChanged={() => setDataVersion((v) => v + 1)}
            />
          </section>
          <section>
            <h2 className="mb-2 text-sm font-semibold text-gray-700">Quiz Assignments</h2>
            <p className="mb-3 text-xs text-gray-500">
              Assign quizzes to a candidate email — on the exam page the candidate just enters
              their details and sees their assigned quizzes.
            </p>
            <AssignmentsTable
              refreshToken={dataVersion}
              onChanged={() => setDataVersion((v) => v + 1)}
            />
          </section>
          <section>
            <h2 className="mb-2 text-sm font-semibold text-gray-700">Candidate Records</h2>
            <ResultsTable
              refreshToken={dataVersion}
              onChanged={() => setDataVersion((v) => v + 1)}
            />
          </section>
        </div>
      )}
      {tab === "quizzes" && (
        <QuizzesTable
          refreshToken={dataVersion}
          onChanged={() => setDataVersion((v) => v + 1)}
        />
      )}
      {tab === "questions" && (
        <QuestionsTable
          refreshToken={dataVersion}
          onChanged={() => setDataVersion((v) => v + 1)}
        />
      )}

      {showSettings && (
        <SettingsModal
          onClose={() => setShowSettings(false)}
          onSaved={() => setShowSettings(false)}
        />
      )}
    </main>
  );
}
