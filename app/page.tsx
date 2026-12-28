"use client";

import { useState } from "react";
import Link from "next/link";
import ResultsTable from "@/components/ResultsTable";
import QuizzesTable from "@/components/QuizzesTable";
import QuestionsTable from "@/components/QuestionsTable";

type TabKey = "candidates" | "quizzes" | "questions";

const TABS: { key: TabKey; label: string }[] = [
  { key: "candidates", label: "Candidates" },
  { key: "quizzes", label: "Quizzes" },
  { key: "questions", label: "Question Bank" },
];

export default function AdminHome() {
  const [tab, setTab] = useState<TabKey>("candidates");
  // Bumped after every mutation — triggers the active table to refetch.
  const [dataVersion, setDataVersion] = useState(0);

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Exam Portal — Admin Backend</h1>
          <p className="text-sm text-gray-500">
            Manage candidates, quizzes and the question bank.
          </p>
        </div>
        <Link
          href="/exam"
          className="rounded bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-700"
        >
          Candidate Portal →
        </Link>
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
        <ResultsTable
          refreshToken={dataVersion}
          onChanged={() => setDataVersion((v) => v + 1)}
        />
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
    </main>
  );
}
