"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { BoardView } from "@/components/board/board-view";
import { Loading, LoadError } from "@/components/common";
import { ApiError } from "@/lib/api";
import { useBoard } from "@/lib/data";

export default function BoardPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, refetch, isFetching } = useBoard(id);
  // Bị xóa khỏi nhóm khi đang mở bảng thì dữ liệu cũ vẫn còn trong bộ nhớ, nhưng không được hiện nữa.
  const gone = error instanceof ApiError && error.status === 404;
  if (!data || gone) return error ? <LoadError error={error} retry={refetch} /> : <Loading />;
  return (
    <Suspense fallback={<Loading />}>
      <BoardView key={id} data={data} fetching={isFetching} />
    </Suspense>
  );
}
