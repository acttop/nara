"use client";
import { useEffect, useState } from "react";
import { getToken, setToken } from "@/lib/client";
import { allPhotoIds, exportPhotos, importPhotos } from "@/lib/photos";
import { DEFAULT_LIMIT, remaining, setGoogleLimit, useQuota } from "@/lib/quota";
import { exportJson, importJson, usePlaces } from "@/lib/store";
import { syncNow, useSyncStatus } from "@/lib/sync";

export function SettingsTab() {
  const places = usePlaces();
  const [token, setTok] = useState("");
  const [msg, setMsg] = useState("");
  const [showTok, setShowTok] = useState(false);
  const [tokMsg, setTokMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const saveToken = async () => {
    setToken(token);
    setTokMsg({ ok: true, text: "확인 중…" });
    try {
      const res = await fetch("/api/check", { headers: { "x-app-token": encodeURIComponent(getToken()) } });
      if (res.ok) {
        setTokMsg({ ok: true, text: "✓ 토큰이 맞습니다. 클라우드 백업을 시작합니다." });
        void syncNow();
      } else if (res.status === 401) {
        setTokMsg({
          ok: false,
          text: `✗ 서버의 APP_ACCESS_TOKEN과 다릅니다. (입력한 길이 ${getToken().length}자) 대소문자·띄어쓰기를 확인해 주세요.`,
        });
      } else setTokMsg({ ok: false, text: `확인하지 못했습니다. [${res.status}]` });
    } catch {
      setTokMsg({ ok: false, text: "네트워크 오류로 확인하지 못했습니다." });
    }
  };
  useEffect(() => setTok(getToken()), []);

  const photoCount = allPhotoIds(places).length;
  const quota = useQuota();
  const sync = useSyncStatus();
  const left = remaining(quota);
  const pct = quota.limit ? Math.min(100, Math.round((quota.used / quota.limit) * 100)) : 0;

  const backup = async () => {
    setMsg(photoCount ? "사진을 포함해 백업 파일을 만드는 중…" : "");
    // 사진은 JPEG data URL로 백업 파일에 함께 담는다
    const data = JSON.parse(exportJson()) as Record<string, unknown>;
    data.photos = await exportPhotos(allPhotoIds(places));
    const json = JSON.stringify(data);
    setMsg("");
    const name = `matzip-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const file = new File([json], name, { type: "application/json" });
    // 아이폰: 공유 시트로 "파일에 저장"/에어드롭/메일 가능
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "맛집 백업" });
        return;
      } catch {
        /* 사용자가 취소하면 다운로드로 대체하지 않음 */
        return;
      }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const restore = async (f: File | undefined) => {
    if (!f) return;
    try {
      const text = await f.text();
      const { added, updated } = importJson(text);
      const parsed = JSON.parse(text) as { photos?: Record<string, string> };
      const photos = parsed.photos ? await importPhotos(parsed.photos) : 0;
      setMsg(`복원 완료: 새로 추가 ${added}곳, 갱신 ${updated}곳, 사진 ${photos}장`);
    } catch (e) {
      setMsg(`복원 실패: ${(e as Error).message}`);
    }
  };

  return (
    <div className="tab">
      <section className="card">
        <div className="section-title">
          클라우드 자동 백업 <span className="src">Supabase</span>
        </div>
        <div className="cloud-line">
          <span className={`sync-badge ${sync.state}`}>
            {sync.state === "syncing" ? "백업 중…" : sync.state === "idle" ? "정상" : sync.state === "offline" ? "오프라인" : sync.state === "off" ? "꺼짐" : "오류"}
          </span>
          <span className="muted small">
            {sync.lastSyncAt
              ? `마지막 백업 ${new Date(sync.lastSyncAt).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}`
              : "아직 백업 전"}
          </span>
        </div>
        {sync.cloudPlaces != null && (
          <p className="small" style={{ margin: "6px 0 0" }}>
            클라우드에 맛집 <b>{sync.cloudPlaces}</b>곳 · 사진 <b>{sync.cloudPhotos}</b>장
          </p>
        )}
        {sync.message && <p className={sync.state === "error" ? "error-text" : "muted small"}>{sync.message}</p>}
        <button type="button" className="btn ghost block" onClick={() => void syncNow()} disabled={sync.state === "syncing"}>
          지금 백업
        </button>
        <p className="muted tiny">
          맛집을 저장·수정·삭제하면 2초 뒤 자동으로 백업되고, 앱을 열 때마다 클라우드와 맞춥니다. 아이폰을 바꾸거나
          다른 기기(아이패드 등)에서 열어도 같은 접근 토큰을 입력하면 기록과 사진이 자동으로 복원됩니다.
        </p>
      </section>

      <section className="card">
        <div className="section-title">파일 백업 · 복원</div>
        <p className="muted small">
          맛집 {places.length}곳, 방문 사진 {photoCount}장이 이 아이폰 Safari에만 저장되어 있습니다. 백업 파일에는 사진도 함께 담깁니다. Safari 방문 기록·웹사이트 데이터를 지우면 함께 삭제되니
          가끔 백업해 두세요.
        </p>
        <div className="row">
          <button type="button" className="btn primary grow" onClick={backup}>백업 파일 내보내기</button>
          <label className="btn ghost grow">
            백업 불러오기
            <input type="file" accept="application/json,.json" hidden onChange={(e) => restore(e.target.files?.[0])} />
          </label>
        </div>
        {msg && <p className="small">{msg}</p>}
      </section>

      <section className="card">
        <div className="section-title">Google 호출 한도 (오늘)</div>
        <div className="quota-line">
          <b>{quota.used}</b>
          <span className="muted"> / {quota.limit === 0 ? "무제한" : `${quota.limit}회`}</span>
          <span className="muted small" style={{ marginLeft: "auto" }}>
            {quota.limit === 0 ? "제한 없음" : left === 0 ? "오늘 한도 소진" : `${left}회 남음`}
          </span>
        </div>
        {quota.limit > 0 && (
          <div className="meter" aria-hidden>
            <span style={{ width: `${pct}%` }} className={pct >= 90 ? "warn" : ""} />
          </div>
        )}
        <div className="field">
          <label>하루 최대 호출 수</label>
          <select
            value={quota.limit}
            onChange={(e) => setGoogleLimit(Number(e.target.value))}
            aria-label="하루 최대 Google 호출 수"
          >
            {[30, 50, DEFAULT_LIMIT, 200, 500].map((n) => (
              <option key={n} value={n}>{n}회{n === DEFAULT_LIMIT ? " (기본)" : ""}</option>
            ))}
            <option value={0}>무제한</option>
          </select>
        </div>
        <p className="muted tiny">
          Google을 부르는 경우: 영업시간·평점 조회, 해외 검색, 카카오에 없는 식당 검색. 국내 검색(카카오)과 12시간 내 다시
          본 식당은 집계되지 않습니다. 한도에 닿으면 Google 기능만 멈추고 국내 검색·저장은 계속됩니다. 매일 0시(한국
          시간)에 초기화되며, 이 아이폰에서의 사용량 기준입니다.
        </p>
      </section>

      <section className="card">
        <div className="section-title">접근 토큰</div>
        <p className="muted small">
          Vercel에 등록한 APP_ACCESS_TOKEN과 같은 값을 입력하세요. 검색과 클라우드 백업에 필요하며, 다른 사람이 내
          기록에 접근하지 못하게 막아 줍니다.
        </p>
        <div className="row">
          <input
            type={showTok ? "text" : "password"}
            value={token}
            onChange={(e) => setTok(e.target.value)}
            placeholder="토큰"
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="btn small ghost" onClick={() => setShowTok((v) => !v)}>
            {showTok ? "숨기기" : "보기"}
          </button>
          <button type="button" className="btn small" onClick={() => void saveToken()}>
            저장
          </button>
        </div>
        {tokMsg && <p className={tokMsg.ok ? "small" : "error-text"}>{tokMsg.text}</p>}
      </section>

      <section className="card">
        <div className="section-title">데이터 출처</div>
        <ul className="small plain">
          <li><b>카카오 로컬 API</b> — 식당 검색, 종류, 주소, 전화, 좌표 (공식 API)</li>
          <li><b>Google Places API</b> — 영업시간, 평점, 리뷰 수 (공식 API, 리뷰 30개 미만은 “리뷰 적음” 표시)</li>
          <li><b>해외</b> — 한국 밖에서는 Google Places로 검색하고, 영업 여부는 식당 현지 시간 기준으로 계산합니다.</li>
          <li><b>링크 분석</b> — 네이버 지도·카카오맵·구글 지도 링크만 열어서 식당명을 확인합니다. 그 외 링크는 열지 않습니다.</li>
        </ul>
        <p className="muted tiny">영업 여부는 Google 정기 영업시간 기준으로 계산합니다. 공휴일·임시휴무는 반영되지 않을 수 있습니다.</p>
      </section>

      <section className="card">
        <div className="section-title">아이폰 홈 화면에 추가</div>
        <ol className="small">
          <li>Safari에서 이 페이지 열기</li>
          <li>하단 공유 버튼(□↑) → <b>홈 화면에 추가</b></li>
          <li>홈 화면의 ‘나의 맛집’ 아이콘으로 실행하면 앱처럼 전체 화면으로 열립니다</li>
        </ol>
      </section>
    </div>
  );
}
