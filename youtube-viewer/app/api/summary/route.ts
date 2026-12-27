import { NextRequest, NextResponse } from "next/server";

// GET /api/summary?v=영상ID → 자막(없으면 설명) 기반 추출식 요약. 무료 범위(외부 AI 키 없음).
// 자막은 InnerTube IOS/ANDROID_VR 클라이언트로 받는다. WEB 클라이언트 timedtext는
// PO 토큰이 없으면 200에 빈 본문이 와서 쓸 수 없다(2026-12 확인).
// 요약은 AI 생성이 아니라 자막에서 핵심 문장을 골라내는 방식이라 사실 왜곡은 적지만
// 문장이 자막 원문 그대로다. 구간별 대표 문장 + 핵심 문장 + 키워드를 돌려준다.

type Cue = { t: number; text: string };
type Point = { t: number; text: string };
type Track = { baseUrl: string; languageCode: string; kind?: string };

const cache = new Map<string, { at: number; body: unknown }>();
const TTL = 60 * 60_000;

const CLIENTS = [
  {
    name: "IOS",
    version: "20.10.4",
    ua: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
    extra: { deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82" },
    headers: {} as Record<string, string>,
  },
  {
    name: "ANDROID_VR",
    version: "1.65.10",
    ua: "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
    extra: { deviceMake: "Oculus", deviceModel: "Quest 3", androidSdkVersion: 32, osName: "Android", osVersion: "12L" },
    headers: { "X-Goog-Api-Format-Version": "2" } as Record<string, string>,
  },
];

async function player(videoId: string) {
  for (const c of CLIENTS) {
    try {
      const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": c.ua, ...c.headers },
        body: JSON.stringify({
          context: { client: { clientName: c.name, clientVersion: c.version, hl: "ko", gl: "KR", ...c.extra } },
          videoId,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) continue;
      const d = await res.json().catch(() => null);
      if (!d || d.playabilityStatus?.status !== "OK") continue;
      const tracks: Track[] = d.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
      return { details: d.videoDetails ?? {}, tracks, ua: c.ua };
    } catch {
      /* 다음 클라이언트 */
    }
  }
  return null;
}

function pickTrack(tracks: Track[]): Track | null {
  if (!tracks.length) return null;
  const score = (t: Track) => {
    const lang = t.languageCode.toLowerCase();
    let s = 0;
    if (lang.startsWith("ko")) s += 40;
    else if (lang.startsWith("en")) s += 30;
    if (t.kind !== "asr") s += 10; // 수동 자막 우선
    return s;
  };
  return [...tracks].sort((a, b) => score(b) - score(a))[0];
}

function clean(s: string): string {
  return s
    .replace(/\[[^\]]{0,20}\]/g, " ")
    .replace(/\([^)]{0,20}\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchCues(track: Track, ua: string): Promise<Cue[]> {
  const res = await fetch(`${track.baseUrl}&fmt=json3`, {
    headers: { "User-Agent": ua },
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  }).catch(() => null);
  if (!res?.ok) return [];
  const text = await res.text();
  if (!text.trim()) return [];
  const cues: Cue[] = [];
  try {
    const d = JSON.parse(text);
    for (const ev of d.events ?? []) {
      const t = clean((ev.segs ?? []).map((s: { utf8?: string }) => s.utf8 ?? "").join(""));
      if (t) cues.push({ t: Math.floor((ev.tStartMs ?? 0) / 1000), text: t });
    }
    return cues;
  } catch {
    /* XML 형식일 수 있음 */
  }
  for (const m of text.matchAll(/<p t="(\d+)"[^>]*>([\s\S]*?)<\/p>/g)) {
    const t = clean(
      m[2]
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">"),
    );
    if (t) cues.push({ t: Math.floor(Number(m[1]) / 1000), text: t });
  }
  return cues;
}

/** 자막 조각을 문장 단위로 합침 (구두점·길이·시간 간격 기준) */
function toSentences(cues: Cue[]): Point[] {
  const out: Point[] = [];
  let cur = "";
  let start = 0;
  let prevT = 0;
  const flush = () => {
    const text = cur.trim();
    if (text.length >= 12) out.push({ t: start, text });
    cur = "";
  };
  for (const cue of cues) {
    if (out.length && out[out.length - 1].text === cue.text) continue;
    if (!cur) start = cue.t;
    if (cur && cue.t - prevT > 4) flush(), (start = cue.t);
    cur = cur ? `${cur} ${cue.text}` : cue.text;
    prevT = cue.t;
    if (/[.!?…。]$/.test(cue.text) || cur.length >= 110) flush();
  }
  flush();
  // 연속 중복·포함 관계 정리
  return out.filter((s, i) => i === 0 || s.text !== out[i - 1].text);
}

const STOP = new Set(
  "그리고 그래서 하지만 그런데 그러면 이제 지금 오늘 정말 진짜 그냥 조금 많이 너무 매우 아주 그거 이거 저거 여기 거기 어디 뭐 어떻게 왜 우리 저희 여러분 제가 저는 그는 그녀 이것은 그것은 있는 없는 하는 되는 같은 다른 모든 어떤 그런 이런 저런 정도 때문 경우 통해 대해 위한 있는것 같아요 합니다 입니다 있어요 없어요 해요 돼요 거예요 the a an and or but if then so of to in on for with is are was were be this that it you i we they he she as at by from have has not".split(
    " ",
  ),
);

function tokens(s: string): string[] {
  return (s.toLowerCase().match(/[가-힣a-z0-9]{2,}/g) ?? []).filter((w) => !STOP.has(w));
}

function summarize(sentences: Point[], title: string, duration: number) {
  const tf = new Map<string, number>();
  for (const s of sentences) for (const w of new Set(tokens(s.text))) tf.set(w, (tf.get(w) ?? 0) + 1);
  const titleWords = new Set(tokens(title));
  const scored = sentences.map((s, i) => {
    const ws = [...new Set(tokens(s.text))];
    let score = ws.reduce((a, w) => a + Math.log(1 + (tf.get(w) ?? 0)), 0) / Math.max(4, ws.length);
    score += ws.filter((w) => titleWords.has(w)).length * 0.35;
    if (i < sentences.length * 0.1) score += 0.15; // 도입부 가산
    if (s.text.length < 25) score -= 0.3;
    if (s.text.length > 130) score -= 0.2;
    return { ...s, score, i };
  });

  // 핵심 문장: 점수 상위이되 서로 너무 붙은 문장은 제외
  const picked: typeof scored = [];
  for (const s of [...scored].sort((a, b) => b.score - a.score)) {
    if (picked.length >= 5) break;
    if (picked.some((p) => Math.abs(p.i - s.i) < 3)) continue;
    picked.push(s);
  }
  const points = picked.sort((a, b) => a.t - b.t).map(({ t, text }) => ({ t, text }));

  // 구간별 대표 문장 (6분 이상이면 최대 6구간)
  const sections: Point[] = [];
  if (duration >= 360) {
    const n = Math.min(6, Math.max(3, Math.floor(duration / 300)));
    for (let k = 0; k < n; k++) {
      const from = (duration / n) * k;
      const to = (duration / n) * (k + 1);
      const best = scored.filter((s) => s.t >= from && s.t < to).sort((a, b) => b.score - a.score)[0];
      if (best) sections.push({ t: best.t, text: best.text });
    }
  }

  const keywords = [...tf.entries()]
    .filter(([w, c]) => c >= 2 && w.length >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([w]) => w);
  return { points, sections, keywords };
}

/** 설명란의 "0:00 인트로" 형식 챕터 추출 */
function chapters(desc: string): { t: number; label: string }[] {
  const out: { t: number; label: string }[] = [];
  for (const line of desc.split("\n")) {
    const m = line.trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)\s*[-–—:·]?\s*(.{2,60})$/);
    if (!m) continue;
    const t = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    out.push({ t, label: m[4].trim() });
  }
  return out.length >= 3 ? out.slice(0, 30) : [];
}

function descriptionPoints(desc: string): Point[] {
  return desc
    .split(/\n{2,}|\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 20 && !/^https?:\/\//.test(l) && !/^#/.test(l) && !/^\d{1,2}:\d{2}/.test(l))
    .slice(0, 5)
    .map((text) => ({ t: 0, text: text.slice(0, 220) }));
}

export async function GET(req: NextRequest) {
  const videoId = req.nextUrl.searchParams.get("v") ?? "";
  if (!/^[\w-]{11}$/.test(videoId)) return NextResponse.json({ error: "잘못된 요청입니다." }, { status: 400 });

  const hit = cache.get(videoId);
  if (hit && Date.now() - hit.at < TTL) return NextResponse.json(hit.body);

  const p = await player(videoId);
  if (!p) {
    return NextResponse.json(
      { error: "영상 정보를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요." },
      { status: 502 },
    );
  }
  const title: string = p.details.title ?? "";
  const desc: string = p.details.shortDescription ?? "";
  const duration = Number(p.details.lengthSeconds ?? 0);
  const ch = chapters(desc);

  const track = pickTrack(p.tracks);
  const cues = track ? await fetchCues(track, p.ua) : [];
  const sentences = toSentences(cues);

  let body: Record<string, unknown>;
  if (sentences.length >= 5) {
    const { points, sections, keywords } = summarize(sentences, title, duration);
    body = {
      source: "captions",
      lang: track?.languageCode ?? "",
      auto: track?.kind === "asr",
      duration,
      keywords,
      points,
      sections,
      chapters: ch,
    };
  } else {
    const points = descriptionPoints(desc);
    if (!points.length && !ch.length) {
      return NextResponse.json(
        { error: "이 영상은 자막이 없고 설명도 짧아 요약할 내용이 없습니다." },
        { status: 404 },
      );
    }
    body = { source: "description", lang: "", auto: false, duration, keywords: [], points, sections: [], chapters: ch };
  }

  cache.set(videoId, { at: Date.now(), body });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return NextResponse.json(body);
}
