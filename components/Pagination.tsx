"use client";

/**
 * Shared pagination footer for the server-paged admin tables
 * (first / prev / page indicator / next / last). Rendered only when there
 * is more than one page — small datasets keep the old compact look.
 */
export default function Pagination({
  page,
  totalPages,
  total,
  unit,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  unit: string; // e.g. "candidates" — used in the tooltip / summary
  onPageChange: (page: number) => void;
}) {
  if (totalPages <= 1) return null;

  const btn =
    "flex h-7 w-7 items-center justify-center rounded border border-gray-300 bg-white text-gray-600 hover:bg-gray-50 disabled:opacity-30 disabled:hover:bg-white transition-colors";

  return (
    <div className="mt-3 flex items-center justify-center gap-2 text-xs text-gray-500">
      <button
        onClick={() => onPageChange(1)}
        disabled={page === 1}
        className={btn}
        title={`First page (${total} ${unit} total)`}
        aria-label="First page"
      >
        «
      </button>
      <button
        onClick={() => onPageChange(Math.max(1, page - 1))}
        disabled={page === 1}
        className={btn}
        title="Previous page"
        aria-label="Previous page"
      >
        ‹
      </button>
      <span className="px-1 font-medium text-gray-700">
        Page {page} of {totalPages}
        <span className="ml-2 font-normal text-gray-400">
          {total.toLocaleString()} {unit}
        </span>
      </span>
      <button
        onClick={() => onPageChange(Math.min(totalPages, page + 1))}
        disabled={page === totalPages}
        className={btn}
        title="Next page"
        aria-label="Next page"
      >
        ›
      </button>
      <button
        onClick={() => onPageChange(totalPages)}
        disabled={page === totalPages}
        className={btn}
        title="Last page"
        aria-label="Last page"
      >
        »
      </button>
    </div>
  );
}
