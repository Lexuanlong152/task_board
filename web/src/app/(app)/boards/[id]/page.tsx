"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { BoardView } from "@/components/board/board-view";
import { Loading, LoadError } from "@/components/common";
import { useBoard } from "@/lib/data";

export default function BoardPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, refetch } = useBoard(id);
  if (!data) return error ? <LoadError error={error} retry={refetch} /> : <Loading />;
  return (
    <Suspense fallback={<Loading />}>
      <BoardView key={id} data={data} />
    </Suspense>
  );
}
