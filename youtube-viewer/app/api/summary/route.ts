import { NextRequest, NextResponse } from "next/server";
import { apiKey } from "@/lib/server";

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
  {
    name: "ANDROID",
    version: "20.10.38",
    ua: "com.google.android.youtube/20.10.38 (Linux; U; Android 14; SM-S928N Build/UP1A.231005.007) gzip",
    extra: { deviceMake: "Samsung", deviceModel: "SM-S928N", androidSdkVersion: 34, osName: "Android", osVersion: "14" },
    headers: { "X-Goog-Api-Format-Version": "2" } as Record<string, string>,
  },
  {
    name: "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
    version: "2.0",
    ua: "Mozilla/5.0 (PlayStation; PlayStation 4/12.02) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.4 Safari/605.1.15",
    extra: {},
    headers: {} as Record<string, string>,
  },
  {
    // 자막은 못 받아도 제목·설명은 오는 경우가 있어 마지막 대체용
    name: "WEB",
    version: "2.20241219.01.00",
    ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
    extra: {},
    headers: {} as Record<string, string>,
  },
];

type PlayerInfo = {
  details: { title?: string; shortDescription?: string; lengthSeconds?: string };
  tracks: Track[];
  ua: string;
};

async function player(videoId: string): Promise<PlayerInfo | null> {
  // Vercel 서버 IP에서는 LOGIN_REQUIRED(봇 확인)로 막히는 경우가 있다.
  // 그때도 videoDetails(제목·설명)가 실려 오는 응답이 있어 버리지 않고 대체용으로 보관한다.
  const collected: PlayerInfo[] = [];
  let fallback: PlayerInfo | null = null;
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
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        console.error(`[summary] ${c.name} HTTP ${res.status} v=${videoId}`);
        continue;
      }
      const d = await res.json().catch(() => null);
      if (!d) continue;
      const tracks: Track[] = d.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
      const info: PlayerInfo = { details: d.videoDetails ?? {}, tracks, ua: c.ua };
      if (d.playabilityStatus?.status === "OK" && tracks.length) {
        // 다른 클라이언트에만 있는 자막(언어/자동)이 있을 수 있어 합치기 위해 보관하고 계속 시도
        collected.push(info);
        fallback = { ua: info.ua, tracks: collected.flatMap((x) => x.tracks), details: Object.assign({}, ...collected.map((x) => x.details)) };
        if (tracks.some((t) => t.languageCode.toLowerCase().startsWith("ko"))) return fallback;
        continue;
      }
      console.error(
        `[summary] ${c.name} status=${d.playabilityStatus?.status} tracks=${tracks.length} desc=${(info.details.shortDescription ?? "").length} v=${videoId}`,
      );
      if (tracks.length || info.details.shortDescription || info.details.title) {
        if (!fallback || tracks.length > fallback.tracks.length) fallback = info;
        if (tracks.some((t) => t.languageCode.toLowerCase().startsWith("ko"))) return fallback;
      }
    } catch (e) {
      console.error(`[summary] ${c.name} 실패 v=${videoId}: ${(e as Error).message}`);
    }
  }
  return fallback;
}

/** InnerTube가 막힐 때 Data API로 제목·설명·길이만이라도 가져옴 (할당량 1 unit) */
async function dataApiDetails(videoId: string): Promise<PlayerInfo["details"] | null> {
  const key = apiKey();
  if (!key) return null;
  try {
    const p = new URLSearchParams({ part: "snippet,contentDetails", id: videoId, key });
    const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?${p}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`[summary] Data API HTTP ${res.status} v=${videoId}`);
      return null;
    }
    const d = await res.json().catch(() => null);
    const item = d?.items?.[0];
    if (!item) return null;
    const iso: string = item.contentDetails?.duration ?? "";
    const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
    const sec = m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
    return {
      title: item.snippet?.title ?? "",
      shortDescription: item.snippet?.description ?? "",
      lengthSeconds: String(sec),
    };
  } catch (e) {
    console.error(`[summary] Data API 실패 v=${videoId}: ${(e as Error).message}`);
    return null;
  }
}

function sortTracks(tracks: Track[]): Track[] {
  const score = (t: Track) => {
    const lang = t.languageCode.toLowerCase();
    let s = 0;
    if (lang.startsWith("ko")) s += 40;
    else if (lang.startsWith("en")) s += 30;
    if (t.kind !== "asr") s += 10; // 수동 자막 우선
    return s;
  };
  const seen = new Set<string>();
  return tracks.filter((t) => { const k = `${t.languageCode}|${t.kind ?? ""}|${t.baseUrl}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => score(b) - score(a));
}

function clean(s: string): string {
  return s
    .replace(/\[[^\]]{0,20}\]/g, " ")
    .replace(/\([^)]{0,20}\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchCues(track: Track, ua: string): Promise<Cue[]> {
  const urls = [`${track.baseUrl}&fmt=json3`, `${track.baseUrl}&fmt=srv3`, `${track.baseUrl}&fmt=vtt`];
  if (!track.languageCode.toLowerCase().startsWith("ko")) urls.unshift(`${track.baseUrl}&fmt=json3&tlang=ko`);
  for (const url of urls) {
    const cues = await fetchCuesUrl(url, ua);
    if (cues.length >= 5) return cues;
  }
  return [];
}

async function fetchCuesUrl(url: string, ua: string): Promise<Cue[]> {
  const res = await fetch(url, {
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
  if (!cues.length) {
    for (const m of text.matchAll(/(\d+):(\d{2}):(\d{2})\.\d+\s*-->.*\n([^\n]+)/g)) {
      const t = clean(m[4].replace(/<[^>]+>/g, ""));
      if (t) cues.push({ t: Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]), text: t });
    }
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
    const want = duration >= 1800 ? 10 : duration >= 600 ? 8 : 6;
    if (picked.length >= want) break;
    if (picked.some((p) => Math.abs(p.i - s.i) < 3)) continue;
    const ws = new Set(tokens(s.text));
    if (picked.some((p) => { const pw = tokens(p.text); return pw.filter((w) => ws.has(w)).length / Math.max(1, Math.min(pw.length, ws.size)) > 0.7; })) continue;
    picked.push(s);
  }
  const points = picked.sort((a, b) => a.t - b.t).map(({ t, text }) => ({ t, text }));

  // 구간별 대표 문장 (6분 이상이면 최대 6구간)
  const sections: Point[] = [];
  if (duration >= 240) {
    const n = Math.min(10, Math.max(3, Math.floor(duration / 240)));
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

const BOILER = /무단\s*전재|재배포|저작권|copyright|©|\(c\)|all rights reserved|AI\s*학습|구독|좋아요|알림\s*설정|인스타그램|페이스북|트위터|카카오|네이버\s*TV|문의|제보|광고|협찬|비즈니스|이메일|@\S+\.\S+|https?:\/\/|www\.|bit\.ly|링크|클릭|댓글|공유해|팔로우|follow|subscribe/i;

function descriptionPoints(desc: string, title = ""): Point[] {
  const cleaned = desc
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !BOILER.test(l) && !/^#/.test(l) && !/^\d{1,2}:\d{2}/.test(l))
    .join(" ")
    .replace(/#\S+/g, " ")
    .replace(/\s+/g, " ");
  const units = cleaned.split(/(?<=[.!?…。])\s+/).map((l) => l.trim())
    .filter((l) => l.length >= 25 && l.length <= 300 && !BOILER.test(l));
  const uniq = [...new Set(units)];
  if (uniq.length <= 8) return uniq.map((text) => ({ t: 0, text }));
  const tf = new Map<string, number>();
  for (const u of uniq) for (const w of new Set(tokens(u))) tf.set(w, (tf.get(w) ?? 0) + 1);
  const tw = new Set(tokens(title));
  const scored = uniq.map((text, i) => {
    const ws = [...new Set(tokens(text))];
    let score = ws.reduce((a, w) => a + Math.log(1 + (tf.get(w) ?? 0)), 0) / Math.max(4, ws.length);
    score += ws.filter((w) => tw.has(w)).length * 0.4;
    if (i < 3) score += 0.3 - i * 0.1;
    return { text, i, score };
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, 8)
    .sort((a, b) => a.i - b.i).map(({ text }) => ({ t: 0, text }));
}

export async function GET(req: NextRequest) {
  const videoId = req.nextUrl.searchParams.get("v") ?? "";
  if (!/^[\w-]{11}$/.test(videoId)) return NextResponse.json({ error: "잘못된 요청입니다." }, { status: 400 });

  const hit = cache.get(videoId);
  if (hit && Date.now() - hit.at < TTL) return NextResponse.json(hit.body);

  const p = await player(videoId);
  let details = p?.details ?? {};
  if (!details.shortDescription) {
    const d = await dataApiDetails(videoId);
    if (d) details = { ...d, ...details, shortDescription: d.shortDescription };
  }
  if (!p && !details.title && !details.shortDescription) {
    return NextResponse.json(
      { error: "영상 정보를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요." },
      { status: 502 },
    );
  }
  const title: string = details.title ?? "";
  const desc: string = details.shortDescription ?? "";
  const duration = Number(details.lengthSeconds ?? 0);
  const ch = chapters(desc);

  // 첫 자막이 빈 본문이면 다음 후보(다른 언어/자동)도 시도
  let track: Track | null = null;
  let sentences: Point[] = [];
  for (const t of sortTracks(p?.tracks ?? []).slice(0, 6)) {
    const cues = await fetchCues(t, p!.ua);
    sentences = toSentences(cues);
    if (sentences.length >= 3) {
      track = t;
      break;
    }
    console.error(`[summary] 자막 부족 lang=${t.languageCode} kind=${t.kind ?? ""} sentences=${sentences.length} v=${videoId}`);
  }

  let body: Record<string, unknown>;
  if (sentences.length >= 3) {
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
      descPoints: descriptionPoints(desc, title).slice(0, 3),
    };
  } else {
    const points = descriptionPoints(desc, title);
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
