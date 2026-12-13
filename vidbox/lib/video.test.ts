import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVideoUrl, embedUrl, defaultTitle, parseTime, formatTime, extractUrl, PLAYER_SANDBOX } from "./video.ts";

const H = { hostname: "vidbox.example.app" };

test("parseTime", () => {
  assert.equal(parseTime("90"), 90);
  assert.equal(parseTime("1m30s"), 90);
  assert.equal(parseTime("1h2m3s"), 3723);
  assert.equal(parseTime("1:30"), 90);
  assert.equal(parseTime("1:02:03"), 3723);
  assert.equal(parseTime("abc"), 0);
  assert.equal(formatTime(3723), "1:02:03");
  assert.equal(formatTime(65), "1:05");
});

test("공유 문구에서 주소만 꺼냄", () => {
  assert.equal(extractUrl("이거 봐 https://youtu.be/dQw4w9WgXcQ?si=abc 재밌음"), "https://youtu.be/dQw4w9WgXcQ?si=abc");
  assert.equal(extractUrl("youtu.be/dQw4w9WgXcQ"), "https://youtu.be/dQw4w9WgXcQ");
  assert.equal(extractUrl("그냥 글자"), null);
});

test("YouTube 여러 형태", () => {
  const cases = [
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s",
    "https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=90",
    "https://youtu.be/dQw4w9WgXcQ?t=90",
    "https://www.youtube.com/live/dQw4w9WgXcQ?t=90",
  ];
  for (const c of cases) {
    const v = parseVideoUrl(c)!;
    assert.equal(v.key, "youtube:dQw4w9WgXcQ", c);
    assert.equal(v.start, 90, c);
  }
  const s = parseVideoUrl("https://youtube.com/shorts/dQw4w9WgXcQ?feature=share")!;
  assert.equal(s.vertical, true);
  assert.equal(s.url, "https://www.youtube.com/shorts/dQw4w9WgXcQ");
  const e = embedUrl(parseVideoUrl("https://youtu.be/dQw4w9WgXcQ?t=90")!, H);
  assert.match(e, /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/);
  assert.match(e, /start=90/);
  assert.match(e, /rel=0/);
  const pl = parseVideoUrl("https://www.youtube.com/playlist?list=PL1234abcd")!;
  assert.equal(pl.key, "youtube:list:PL1234abcd");
  assert.match(embedUrl(pl, H), /embed\/videoseries\?.*list=PL1234abcd/);
});

test("Vimeo / Dailymotion / Twitch / 네이버TV / Bilibili", () => {
  const vm = parseVideoUrl("https://vimeo.com/76979871/abcdef1234")!;
  assert.equal(vm.key, "vimeo:76979871");
  assert.match(embedUrl(vm, H), /player\.vimeo\.com\/video\/76979871\?.*h=abcdef1234/);

  const dm = parseVideoUrl("https://dai.ly/x8abcd1")!;
  assert.equal(dm.key, "dailymotion:x8abcd1");
  assert.match(embedUrl(dm, H), /dailymotion\.com\/embed\/video\/x8abcd1/);

  const tw = parseVideoUrl("https://www.twitch.tv/videos/123456789?t=1h0m5s")!;
  assert.equal(tw.key, "twitch:v123456789");
  assert.equal(tw.start, 3605);
  const twe = embedUrl(tw, H);
  assert.match(twe, /parent=vidbox\.example\.app/);
  assert.match(twe, /video=v123456789/);
  assert.equal(parseVideoUrl("https://www.twitch.tv/somechannel/clip/FunnyClip-abc")!.key, "twitch:clip:FunnyClip-abc");
  assert.equal(parseVideoUrl("https://twitch.tv/SomeStreamer")!.key, "twitch:ch:somestreamer");

  const nv = parseVideoUrl("https://tv.naver.com/v/12345678")!;
  assert.equal(embedUrl(nv, H), "https://tv.naver.com/embed/12345678?autoPlay=true");

  const bb = parseVideoUrl("https://www.bilibili.com/video/BV1xx411c7mD/?p=1")!;
  assert.equal(bb.key, "bilibili:BV1xx411c7mD");
});

test("영상 파일·일반 웹페이지·잘못된 주소", () => {
  const f = parseVideoUrl("https://example.com/media/clip.mp4?x=1")!;
  assert.equal(f.provider, "file");
  const w = parseVideoUrl("https://some-video-site.example/watch/123")!;
  assert.equal(w.provider, "web");
  assert.equal(parseVideoUrl("javascript:alert(1)"), null);
  assert.equal(parseVideoUrl("ftp://x.com/a.mp4"), null);
  assert.equal(parseVideoUrl(""), null);
});

test("sandbox에 새 창·화면 이동 권한이 없음 (광고 링크 차단의 핵심)", () => {
  assert.ok(!PLAYER_SANDBOX.includes("allow-popups"));
  assert.ok(!PLAYER_SANDBOX.includes("allow-top-navigation"));
  assert.ok(PLAYER_SANDBOX.includes("allow-scripts"));
});

test("기본 제목", () => {
  assert.equal(defaultTitle(parseVideoUrl("https://www.twitch.tv/videos/123456789")!), "Twitch 다시보기 123456789");
  assert.equal(defaultTitle(parseVideoUrl("https://cdn.example.com/a/%EC%98%81%EC%83%81.mp4")!), "cdn.example.com · 영상.mp4");
});
