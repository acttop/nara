"use client";

// 📺 TV로 보기 (Google 크롬캐스트)
// - 크롬(안드로이드·PC): 영상 파일(.mp4 등)은 Cast SDK로 TV에 직접 전송. 그 밖의 영상은 크롬 메뉴의 "전송"(탭 전송) 안내.
// - 아이폰·아이패드: Safari는 크롬캐스트를 지원하지 않음(Apple 정책) → 원본 앱에서 전송하거나 AirPlay 안내.

import { useEffect, useState } from "react";
import { PROVIDER_LABEL, type Video } from "@/lib/video";
import { detectPlatform, type Platform } from "@/lib/platform";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    __onGCastApiAvailable?: (ok: boolean) => void;
    cast?: any;
    chrome?: any;
  }
}

const CAST_SDK = "https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1";

let sdkPromise: Promise<boolean> | null = null;

/** Cast SDK 불러오기 (크롬에서만 성공). 처음 버튼을 눌렀을 때만 받는다. */
export function loadCastSdk(): Promise<boolean> {
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise<boolean>((resolve) => {
    if (window.cast?.framework) return resolve(true);
    const timer = setTimeout(() => resolve(false), 8000);
    window.__onGCastApiAvailable = (ok) => {
      clearTimeout(timer);
      if (ok && window.cast?.framework) {
        window.cast.framework.CastContext.getInstance().setOptions({
          receiverApplicationId: window.chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
          autoJoinPolicy: window.chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED,
        });
      }
      resolve(!!ok);
    };
    const s = document.createElement("script");
    s.src = CAST_SDK;
    s.async = true;
    s.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
    document.head.appendChild(s);
  });
  return sdkPromise;
}

function mimeOf(url: string) {
  if (/\.m3u8(?:$|[?#])/i.test(url)) return "application/x-mpegurl";
  if (/\.webm(?:$|[?#])/i.test(url)) return "video/webm";
  return "video/mp4";
}

/** 영상 파일을 TV로 보낸다. 성공하면 TV 이름을 돌려줌. */
async function castFile(url: string, title: string, startAt: number): Promise<string> {
  const ctx = window.cast.framework.CastContext.getInstance();
  await ctx.requestSession(); // 크롬이 기기 선택 창을 띄움
  const session = ctx.getCurrentSession();
  const media = new window.chrome.cast.media.MediaInfo(url.split("#")[0], mimeOf(url));
  media.metadata = new window.chrome.cast.media.GenericMediaMetadata();
  media.metadata.title = title;
  const req = new window.chrome.cast.media.LoadRequest(media);
  req.currentTime = startAt;
  await session.loadMedia(req);
  return session.getCastDevice()?.friendlyName ?? "TV";
}

export function CastSheet({
  video,
  title,
  getTime,
  onCasting,
  onClose,
}: {
  video: Video;
  title: string;
  /** 지금 재생 위치(영상 파일일 때) */
  getTime: () => number;
  /** TV로 보내기 시작했을 때(기기의 영상은 멈춤) */
  onCasting: (device: string) => void;
  onClose: () => void;
}) {
  const [platform, setPlatform] = useState<Platform>("other");
  const [sdk, setSdk] = useState<"loading" | "ready" | "none">("loading");
  const [msg, setMsg] = useState("");
  const isFile = video.provider === "file";

  useEffect(() => {
    const p = detectPlatform(navigator.userAgent, navigator.maxTouchPoints ?? 0);
    setPlatform(p);
    if (isFile && (p === "android-chrome" || p === "desktop-chrome")) {
      loadCastSdk().then((ok) => setSdk(ok ? "ready" : "none"));
    } else setSdk("none");
  }, [isFile]);

  const site = PROVIDER_LABEL[video.provider];

  return (
    <div className="sheetbg" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="TV로 보기">
        <h2>📺 TV로 보기 (크롬캐스트)</h2>

        {isFile && sdk === "ready" && (
          <>
            <button
              className="primary"
              onClick={async () => {
                setMsg("TV 선택 창을 여는 중…");
                try {
                  const name = await castFile(video.url, title, getTime());
                  setMsg("");
                  onCasting(name);
                } catch (e) {
                  const code = (e as { code?: string } | string | undefined) ?? "";
                  setMsg(String(code).includes("cancel") ? "" : "TV로 보내지 못했습니다. TV와 같은 와이파이인지 확인해 주세요.");
                }
              }}
            >
              크롬캐스트로 보내기
            </button>
            <p className="castnote">광고 없이 영상만 TV에서 재생됩니다. 지금 보던 위치부터 이어집니다.</p>
          </>
        )}
        {msg && <p className="castnote">{msg}</p>}

        {platform === "ios" ? (
          <>
            <p className="castwarn">
              아이폰·아이패드 브라우저에서는 크롬캐스트로 바로 보낼 수 없습니다(Apple이 Safari에서 구글 캐스트를 지원하지 않음).
            </p>
            <h3>할 수 있는 방법</h3>
            <ol className="caststeps">
              {video.provider !== "file" && video.provider !== "web" && (
                <li>
                  <b>{site} 앱에서 전송</b>: 아래 버튼으로 {site} 앱을 연 뒤 화면 위의 전송 아이콘을 누릅니다.
                  {video.provider === "youtube" && " (YouTube 앱에서는 광고가 나올 수 있습니다)"}
                  <div className="row">
                    <a className="btnlink" href={video.url} target="_blank" rel="noopener noreferrer">
                      {site} 앱에서 열기
                    </a>
                  </div>
                </li>
              )}
              <li>
                <b>AirPlay 지원 TV라면</b>: 제어 센터 → <b>화면 미러링</b> → TV 선택. 삼성·LG 최근 TV는 대부분 AirPlay를 지원합니다.
              </li>
              <li>
                <b>안드로이드 휴대폰이나 PC 크롬</b>에서 이 앱을 열면 크롬 메뉴의 <b>전송</b>으로 TV에 바로 보낼 수 있습니다.
              </li>
            </ol>
          </>
        ) : platform === "android-chrome" || platform === "desktop-chrome" ? (
          !isFile || sdk === "none" ? (
            <>
              <h3>크롬에서 이 화면을 TV로 보내기</h3>
              <ol className="caststeps">
                {platform === "android-chrome" ? (
                  <li>크롬 오른쪽 위 <b>⋮</b> → <b>전송…</b> → TV(크롬캐스트) 선택</li>
                ) : (
                  <li>크롬 오른쪽 위 <b>⋮</b> → <b>전송, 저장, 공유</b> → <b>전송…</b> → TV 선택 (소스: <b>탭 전송</b>)</li>
                )}
                <li>TV에 이 화면이 나오면 영상을 전체 화면으로 재생합니다.</li>
              </ol>
              <p className="castnote">
                이 방법은 화면을 그대로 비추므로 광고 링크 차단도 그대로 유지됩니다. 휴대폰·PC와 TV가 같은 와이파이에 있어야 합니다.
              </p>
            </>
          ) : sdk === "loading" ? (
            <p className="castnote">크롬캐스트 준비 중…</p>
          ) : null
        ) : (
          <p className="castwarn">
            이 브라우저는 크롬캐스트를 지원하지 않습니다. 안드로이드 휴대폰이나 PC의 <b>크롬</b>에서 열어 주세요.
          </p>
        )}

        <div className="row">
          <button onClick={onClose}>닫기</button>
        </div>
      </div>
    </div>
  );
}
