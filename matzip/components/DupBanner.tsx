"use client";
import { useMemo, useState } from "react";
import { findDuplicates } from "@/lib/place";
import { mergeDuplicates } from "@/lib/store";
import type { SavedPlace } from "@/lib/types";

/**
 * 같은 곳이 두 번 저장돼 있으면 알려주고 합치기 버튼을 보여준다.
 * 예) 카카오로 저장한 "고기리막국수"와 Google로 저장한 "고기리막국수" → [중복 1곳 합치기]
 */
export function DupBanner({ places }: { places: SavedPlace[] }) {
  const groups = useMemo(() => findDuplicates(places), [places]);
  const [msg, setMsg] = useState("");
  if (!groups.length) return msg ? <p className="muted small dup-done">{msg}</p> : null;
  const names = groups.map((g) => g[0].name);
  const merge = () => {
    if (!window.confirm(`같은 곳이 두 번 저장된 ${groups.length}곳을 하나로 합칠까요?\n별점·메모·방문 기록은 합쳐서 남깁니다.\n\n${names.join(", ")}`)) return;
    const n = mergeDuplicates();
    setMsg(`✅ 중복 기록 ${n}건을 합쳤습니다.`);
  };
  return (
    <div className="card dup-banner" role="status">
      <span className="small">
        🔁 같은 곳이 두 번 저장돼 있어요: <b>{names.slice(0, 3).join(", ")}</b>
        {names.length > 3 ? ` 외 ${names.length - 3}곳` : ""}
      </span>
      <button type="button" className="btn primary" onClick={merge}>
        합치기
      </button>
    </div>
  );
}
