/**
 * Shell skeletons — no blank screen while a screen's code loads: the skeleton has the SHAPE of what is coming (a POS has
 * two panes, a list has a toolbar and rows, a dashboard has tiles and a chart). It holds the nav progress bar while shown.
 */
import { useLocation } from "react-router-dom";
import { Skeleton } from "@/ui";
import { useNavHold } from "./NavProgress";

export type SkeletonKind = "dashboard" | "list" | "pos" | "board" | "form";

export function kindForPath(path: string): SkeletonKind {
  if (/^\/(pos|kiosk|callcenter)(\/|$)/.test(path)) return "pos";
  if (/^\/(floor|kitchen|kds|waiter|host|queue|services)(\/|$)/.test(path)) return "board";
  if (/^\/(settings|ops-settings|constants|me)(\/|$)/.test(path)) return "form";
  if (/^\/(summary|overview|reports|finance\/?$)/.test(path) || path === "/") return "dashboard";
  return "list";
}

function Tiles({ n = 4 }: { n?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="sf-card rounded-[22px] border border-line p-4">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="mt-4 h-7 w-28" />
          <Skeleton className="mt-3 h-3 w-20" />
        </div>
      ))}
    </div>
  );
}

function Rows({ n = 8 }: { n?: number }) {
  return (
    <div className="sf-card overflow-hidden rounded-[20px] border border-line">
      <div className="flex gap-6 border-b border-line bg-surface-2/70 px-4 py-3">
        {[20, 28, 16, 14].map((w, i) => (
          <span key={i} style={{ width: `${w}%` }}>
            <Skeleton className="h-3" rounded="rounded" />
          </span>
        ))}
      </div>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center gap-6 border-b border-line px-4 py-3.5 last:border-0">
          <Skeleton className="h-4 w-[18%]" />
          <Skeleton className="h-4 w-[30%]" />
          <Skeleton className="h-4 w-[14%]" />
          <Skeleton className="ms-auto h-4 w-16" />
        </div>
      ))}
    </div>
  );
}

export function ShellSkeleton({ kind }: { kind: SkeletonKind }) {
  useNavHold();
  if (kind === "pos")
    return (
      <div className="grid h-[calc(100dvh-140px)] gap-3 md:grid-cols-[1fr_380px]" aria-busy>
        <div className="grid content-start gap-3">
          <div className="flex gap-2">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-10 w-24" rounded="rounded-full" />
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 12 }, (_, i) => (
              <Skeleton key={i} className="h-32" rounded="rounded-[20px]" />
            ))}
          </div>
        </div>
        <Skeleton className="max-md:hidden h-full" rounded="rounded-[22px]" />
      </div>
    );
  if (kind === "board")
    return (
      <div className="grid gap-4" aria-busy>
        <Skeleton className="h-10 w-56" />
        <Tiles n={4} />
        <Skeleton className="h-[52vh]" rounded="rounded-[22px]" />
      </div>
    );
  if (kind === "form")
    return (
      <div className="grid gap-4" aria-busy>
        <Skeleton className="h-10 w-56" />
        <div className="flex gap-2 overflow-hidden">
          {Array.from({ length: 7 }, (_, i) => (
            <Skeleton key={i} className="h-9 w-24 shrink-0" rounded="rounded-full" />
          ))}
        </div>
        <div className="sf-card grid gap-4 rounded-[22px] border border-line p-5">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="grid gap-2">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-11 w-full" rounded="rounded-xl" />
            </div>
          ))}
        </div>
      </div>
    );
  if (kind === "dashboard")
    return (
      <div className="grid gap-4" aria-busy>
        <Skeleton className="h-10 w-64" />
        <Tiles n={8} />
        <Skeleton className="h-72" rounded="rounded-[22px]" />
      </div>
    );
  return (
    <div className="grid gap-4" aria-busy>
      <Skeleton className="h-10 w-56" />
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-9 w-64" rounded="rounded-[10px]" />
        <Skeleton className="h-9 w-24" rounded="rounded-[10px]" />
        <Skeleton className="h-9 w-24" rounded="rounded-[10px]" />
      </div>
      <Rows />
    </div>
  );
}

/** the shell's Suspense fallback: picks the skeleton for the URL */
export function RouteSkeleton() {
  const { pathname } = useLocation();
  return <ShellSkeleton kind={kindForPath(pathname)} />;
}
