"use client";

import clsx from "clsx";
import Link from "next/link";
import { useId, type ReactNode } from "react";
import type { Board, BoardStats } from "@/lib/api";
import { daysUntil } from "@/lib/format";
import { Avatar } from "../common";

/** Bước chia trục tròn số, để trục có tối đa bốn vạch. */
function axis(max: number) {
  let step = 1;
  for (let i = 0; max / step > 4; i++) step = [1, 2, 5][i % 3] * 10 ** Math.floor(i / 3);
  const top = Math.max(1, Math.ceil(max / step)) * step;
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

const shortDay = (date: string, plus = 0) => {
  const [y, m, d] = date.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d + plus));
  return `${at.getUTCDate()}/${at.getUTCMonth() + 1}`;
};

/** Các con số hiện tại tính từ chính dữ liệu của bảng, nên luôn khớp với những gì đang thấy trên bảng. */
export function StatsView({ board, stats }: { board: Board; stats: BoardStats }) {
  const doneColumns = new Set(board.columns.filter((c) => c.isDone).map((c) => c.id));
  const open = board.cards.filter((c) => !doneColumns.has(c.columnId));
  const days = (date: string | null) => (date ? daysUntil(date) : Infinity);
  const late = open.filter((c) => days(c.dueDate) < 0);
  const soon = open.filter((c) => days(c.dueDate) >= 0 && days(c.dueDate) <= 7);
  const people = [...board.members, null]
    .map((m) => {
      const mine = open.filter((c) => c.assigneeId === (m?.id ?? null));
      return { member: m, total: mine.length, late: mine.filter((c) => late.includes(c)).length };
    })
    .filter((p) => p.total > 0)
    .sort((a, b) => b.total - a.total);
  const median = stats.medianDays === null ? "Chưa có"
    : stats.medianDays < 1 ? "Dưới 1 ngày" : `${stats.medianDays.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} ngày`;
  const boardUrl = `/boards/${board.board.id}`;

  return (
    <div className="grid grid-cols-1 gap-6">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line lg:grid-cols-4">
        <Tile label="Đang mở" value={open.length} />
        <Tile label="Trễ hạn" value={late.length} href={late.length ? `${boardUrl}?due=late` : undefined} />
        <Tile label="Đến hạn trong 7 ngày" value={soon.length} href={soon.length ? `${boardUrl}?due=week` : undefined} />
        <Tile label="Từ lúc tạo tới lúc xong" value={median} note="Trung vị, 8 tuần qua" />
      </dl>
      <WeekChart weeks={stats.weeks} />
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Panel title="Việc đang mở theo người" legend={late.length > 0 && <Legend items={[["bg-danger", "Trễ hạn"], ["bg-chart-done", "Còn lại"]]} />}>
          {people.length === 0 ? <p className="text-muted-foreground">Không còn thẻ nào đang mở.</p> : (
            <Bars rows={people.map(({ member, total, late }) => ({
              key: member?.id ?? "none",
              name: member?.name ?? "Chưa giao",
              icon: member ? <Avatar user={member} className="size-6 text-[10px]" /> : <span aria-hidden className="size-6 rounded-full bg-well" />,
              total,
              parts: [{ value: late, color: "bg-danger" }, { value: total - late, color: "bg-chart-done" }],
              detail: `${total} thẻ${late ? `, ${late} trễ hạn` : ""}`,
            }))} />
          )}
        </Panel>
        <Panel title="Số thẻ theo cột">
          <Bars rows={board.columns.map((c) => {
            const total = board.cards.filter((card) => card.columnId === c.id).length;
            return { key: c.id, name: c.name, total, parts: [{ value: total, color: "bg-chart-done" }], detail: `${total} thẻ` };
          })} />
        </Panel>
      </div>
    </div>
  );
}

function Tile({ label, value, note, href }: { label: string; value: number | string; note?: string; href?: string }) {
  return (
    <div className="bg-surface p-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold">{value}</dd>
      {note && <dd className="mt-0.5 text-xs text-muted-foreground">{note}</dd>}
      {href && <dd className="mt-0.5"><Link href={href} className="text-xs text-muted-foreground underline hover:text-ink">Xem các thẻ</Link></dd>}
    </div>
  );
}

function Panel({ title, legend, children }: { title: string; legend?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-lg border border-line bg-surface p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id={id} className="font-semibold">{title}</h2>
        {legend}
      </div>
      {children}
    </section>
  );
}

function Legend({ items }: { items: [color: string, name: string][] }) {
  return (
    <ul className="flex gap-4 text-xs text-muted-foreground">
      {items.map(([color, name]) => <li key={name} className="flex items-center gap-1.5"><span aria-hidden className={clsx("size-2.5 rounded-xs", color)} />{name}</li>)}
    </ul>
  );
}

type Row = { key: string; name: string; icon?: ReactNode; total: number; parts: { value: number; color: string }[]; detail: string };

function Bars({ rows }: { rows: Row[] }) {
  const max = Math.max(1, ...rows.map((r) => r.total));
  return (
    <ul className="grid gap-3">
      {rows.map((r) => (
        <li key={r.key} title={`${r.name}: ${r.detail}`} aria-label={`${r.name}: ${r.detail}`} className="grid gap-1">
          <div aria-hidden className="flex min-w-0 items-center gap-2">{r.icon}<span className="truncate">{r.name}</span></div>
          <div aria-hidden className="flex items-center gap-2">
            {/* Chừa chỗ cho con số ở đầu thanh dài nhất. */}
            <div className="flex h-3 gap-0.5" style={{ width: `calc((100% - 2.5rem) * ${r.total / max})` }}>
              {r.parts.filter((p) => p.value > 0).map((p) => <span key={p.color} className={clsx("h-full last:rounded-r-sm", p.color)} style={{ flexGrow: p.value }} />)}
            </div>
            <span className="tabular-nums">{r.total}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function WeekChart({ weeks }: { weeks: BoardStats["weeks"] }) {
  const ticks = axis(Math.max(...weeks.flatMap((w) => [w.created, w.done])));
  const top = ticks.at(-1)!;
  const range = (w: BoardStats["weeks"][number]) => `${shortDay(w.start)} đến ${shortDay(w.start, 6)}`;
  const empty = weeks.every((w) => w.created + w.done === 0);
  return (
    <Panel title="Thẻ tạo mới và thẻ xong theo tuần" legend={<Legend items={[["bg-chart-new", "Tạo mới"], ["bg-chart-done", "Xong"]]} />}>
      {empty ? <p className="text-muted-foreground">Chưa có thẻ nào được tạo hay hoàn thành trong 8 tuần qua.</p> : (
        <>
          <div className="relative ml-7 h-48">
            {ticks.map((t) => (
              <div key={t} aria-hidden className="absolute inset-x-0 border-t border-line" style={{ bottom: `${(t / top) * 100}%` }}>
                <span className="absolute -left-7 w-5 -translate-y-1/2 text-right text-xs text-muted-foreground tabular-nums">{t}</span>
              </div>
            ))}
            <ul className="absolute inset-0 flex">
              {weeks.map((w, i) => (
                <li
                  key={w.start} tabIndex={0} aria-label={`Tuần ${range(w)}: ${w.created} tạo mới, ${w.done} xong`}
                  className="group relative flex flex-1 items-end justify-center gap-0.5 rounded-sm -outline-offset-2 hover:bg-ink/5"
                >
                  {([["bg-chart-new", w.created], ["bg-chart-done", w.done]] as const).map(([color, value]) => (
                    <span key={color} className={clsx("w-[30%] max-w-6 rounded-t-sm", color)} style={{ height: `${(value / top) * 100}%` }} />
                  ))}
                  <span aria-hidden className="absolute top-full mt-1.5 text-xs whitespace-nowrap text-muted-foreground">{shortDay(w.start)}</span>
                  <span
                    aria-hidden
                    className={clsx(
                      "pointer-events-none absolute top-2 z-10 hidden rounded-md border border-line bg-surface px-3 py-2 text-xs whitespace-nowrap shadow-lift group-hover:block group-focus-visible:block",
                      i < weeks.length / 2 ? "left-full" : "right-full",
                    )}
                  >
                    <span className="mb-1 block text-muted-foreground">{range(w)}</span>
                    <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 bg-chart-new" /><strong>{w.created}</strong> tạo mới</span>
                    <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 bg-chart-done" /><strong>{w.done}</strong> xong</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <details className="mt-10">
            <summary className="w-fit cursor-pointer text-muted-foreground hover:text-ink">Xem dạng bảng</summary>
            <table className="mt-2 w-full max-w-sm text-left tabular-nums">
              <thead className="text-muted-foreground"><tr><th className="py-1 font-normal">Tuần</th><th className="text-right font-normal">Tạo mới</th><th className="text-right font-normal">Xong</th></tr></thead>
              <tbody className="divide-y divide-line">
                {weeks.map((w) => <tr key={w.start}><th className="py-1 font-normal">{range(w)}</th><td className="text-right">{w.created}</td><td className="text-right">{w.done}</td></tr>)}
              </tbody>
            </table>
          </details>
        </>
      )}
    </Panel>
  );
}
