export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-brand-dark p-4">
      <div className="w-full max-w-sm">
        <p className="mb-5 text-xl font-semibold text-white">Task Board</p>
        <main className="rounded-lg bg-surface p-6 shadow-lift">{children}</main>
      </div>
    </div>
  );
}
