// 단축어로 보낸 영상의 보관함 항목. 서버(/api/save)가 만들고, 앱이 열릴 때 즐겨찾기로 옮긴다.
import type { Provider } from "./video.ts";

export type InboxItem = {
  key: string;
  provider: Provider;
  url: string;
  title: string;
  thumb?: string;
  start: number;
  folder: string;
  note: string;
  savedAt: number;
};

/**
 * 단축어 요청 본문 읽기. 단축어 "URL 내용 가져오기"는 JSON·양식·텍스트 어느 것으로도 보낼 수 있어 셋 다 받는다.
 * 예: {"url":"https://youtu.be/…","folder":"요리"} / url=…&folder=… / 공유 문구 그대로
 */
export function parseSaveBody(contentType: string, raw: string): { text: string; folder: string; note: string; key: string } {
  const out = { text: "", folder: "", note: "", key: "" };
  const ct = contentType.toLowerCase();
  const pick = (o: Record<string, unknown>) => {
    const s = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : "");
    out.text = s("url") || s("text") || s("input");
    out.folder = s("folder");
    out.note = s("note") || s("memo");
    out.key = s("key") || s("password");
  };
  try {
    if (ct.includes("json")) {
      const j = JSON.parse(raw);
      if (j && typeof j === "object") pick(j as Record<string, unknown>);
      else if (typeof j === "string") out.text = j;
    } else if (ct.includes("x-www-form-urlencoded")) {
      pick(Object.fromEntries(new URLSearchParams(raw)));
    } else out.text = raw;
  } catch {
    out.text = raw;
  }
  out.text = out.text.trim().slice(0, 4000);
  out.folder = out.folder.trim().slice(0, 40);
  out.note = out.note.trim().slice(0, 1000);
  return out;
}

/** 보관함 파일에서 읽은 값을 검사 */
export function sanitizeInboxItem(d: unknown): InboxItem | null {
  if (!d || typeof d !== "object") return null;
  const x = d as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const url = str(x.url, 2000);
  if (!str(x.key, 2100) || !/^https?:\/\//i.test(url)) return null;
  const thumb = str(x.thumb, 2000);
  return {
    key: str(x.key, 2100),
    provider: (str(x.provider, 20) || "web") as Provider,
    url,
    title: str(x.title, 300) || url,
    thumb: /^https:\/\//i.test(thumb) ? thumb : undefined,
    start: typeof x.start === "number" && x.start > 0 ? Math.floor(x.start) : 0,
    folder: str(x.folder, 40).trim(),
    note: str(x.note, 1000),
    savedAt: typeof x.savedAt === "number" ? x.savedAt : Date.now(),
  };
}
