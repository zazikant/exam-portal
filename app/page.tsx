import { Suspense } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { ADMIN_COOKIE, verifySessionToken } from "@/lib/adminAuth";
import AdminDashboard from "@/components/AdminDashboard";

export const metadata: Metadata = {
  title: "Exam Portal — Admin",
};

function Loading() {
  return (
    <div className="flex min-h-screen flex-1 items-center justify-center bg-white text-sm text-gray-400">
      Loading…
    </div>
  );
}

/** Server-side guard: only signed-in admins see the dashboard. */
export default function AdminPage() {
  return (
    <Suspense fallback={<Loading />}>
      <AdminGuard />
    </Suspense>
  );
}

async function AdminGuard() {
  const session = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!verifySessionToken(session)) redirect("/login");
  return <AdminDashboard />;
}
