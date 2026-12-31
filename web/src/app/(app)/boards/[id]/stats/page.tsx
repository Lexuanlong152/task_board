"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { StatsView } from "@/components/board/stats";
import { Loading, LoadError } from "@/components/common";
import { ApiError } from "@/lib/api";
import { useBoard, useStats } from "@/lib/data";
import { useLiveBoard } from "@/lib/live";

export default function StatsPage() {
  const { id } = useParams<{ id: string }>();
  const board = useBoard(id);
  const stats = useStats(id);
  useLiveBoard(id); // số liệu đổi theo khi bảng thay đổi
  const error = board.error ?? stats.error;
  const gone = error instanceof ApiError && error.status === 404;
  if (!board.data || !stats.data || gone) {
    return error ? <LoadError error={error} retry={() => Promise.all([board.refetch(), stats.refetch()])} /> : <Loading />;
  }
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <Link href={`/boards/${id}`} className="break-words text-muted-foreground hover:text-ink hover:underline">{board.data.board.name}</Link>
      <h1 className="mt-1 mb-6 text-2xl font-semibold">Thống kê</h1>
      <StatsView board={board.data} stats={stats.data} />
    </div>
  );
}
