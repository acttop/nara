import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVideoUrl, embedUrl, defaultTitle, parseTime, formatTime, extractUrl, PLAYER_SANDBOX, mergeResolved } from "./video.ts";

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

test("TikTok / Instagram / SOOP / Facebook", () => {
  const tt = parseVideoUrl("https://www.tiktok.com/@someone/video/7312345678901234567?is_from_webapp=1")!;
  assert.equal(tt.key, "tiktok:7312345678901234567");
  assert.equal(tt.vertical, true);
  assert.match(embedUrl(tt, H), /tiktok\.com\/player\/v1\/7312345678901234567/);
  const ig = parseVideoUrl("https://www.instagram.com/reel/C1abcDEF_gh/?igsh=xyz")!;
  assert.equal(embedUrl(ig, H), "https://www.instagram.com/reel/C1abcDEF_gh/embed/");
  assert.equal(parseVideoUrl("https://www.instagram.com/reels/C1abcDEF_gh/")!.key, "instagram:C1abcDEF_gh");
  const sp = parseVideoUrl("https://vod.sooplive.co.kr/player/123456789")!;
  assert.match(embedUrl(sp, H), /vod\.sooplive\.co\.kr\/player\/123456789\/embed/);
  assert.equal(parseVideoUrl("https://vod.afreecatv.com/player/123456789")!.key, "soop:123456789");
  const fb = parseVideoUrl("https://www.facebook.com/somepage/videos/1234567890123/")!;
  assert.equal(fb.key, "facebook:1234567890123");
  assert.match(embedUrl(fb, H), /facebook\.com\/plugins\/video\.php\?href=/);
});

test("단축 주소·안내 문구", async () => {
  const { isShortLink, pageHint } = await import("./video.ts");
  assert.ok(isShortLink("https://naver.me/AbCdEf"));
  assert.ok(isShortLink("https://vt.tiktok.com/ZSabc/"));
  assert.ok(!isShortLink("https://youtu.be/dQw4w9WgXcQ"));
  // 홈·채널 주소 → web + 구체적 안내, 차단 모드 버튼 없음
  for (const u of ["https://www.youtube.com/", "https://m.youtube.com/@channel", "https://www.youtube.com/results?search_query=a"]) {
    const v = parseVideoUrl(u)!;
    assert.equal(v.provider, "web", u);
    assert.equal(pageHint(v.url)!.canTry, false, u);
  }
  assert.match(pageHint("https://www.netflix.com/watch/1")!.title, /OTT/);
  assert.equal(pageHint("https://some-site.example/v/1"), null);
});

test("공유 주소: 원본 사이트 + 시작 위치", async () => {
  const { shareUrl } = await import("./video.ts");
  assert.equal(shareUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ", 90), "https://youtu.be/dQw4w9WgXcQ?t=90");
  assert.equal(shareUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "https://youtu.be/dQw4w9WgXcQ");
  assert.equal(shareUrl("https://www.youtube.com/shorts/dQw4w9WgXcQ", 5), "https://www.youtube.com/shorts/dQw4w9WgXcQ");
  assert.equal(shareUrl("https://vimeo.com/76979871", 30), "https://vimeo.com/76979871#t=30s");
  assert.equal(shareUrl("https://www.twitch.tv/videos/123456789", 3605), "https://www.twitch.tv/videos/123456789?t=1h0m5s");
  assert.equal(shareUrl("https://tv.naver.com/v/12345678", 10), "https://tv.naver.com/v/12345678");
});

test("Facebook·Instagram 앱 공유 주소(릴스)", async () => {
  const { isShortLink } = await import("./video.ts");
  const fb = parseVideoUrl("https://www.facebook.com/share/r/1AbCdEfGhJ/?mibextid=wwXIfr")!;
  assert.equal(fb.provider, "facebook");
  assert.equal(fb.key, "facebook:share:1AbCdEfGhJ");
  assert.equal(fb.vertical, true);
  assert.ok(isShortLink(fb.url)); // 서버가 원래 주소로 풀어 봄
  assert.match(embedUrl(fb, H), /plugins\/video\.php\?href=https%3A%2F%2Fwww\.facebook\.com%2Fshare%2Fr%2F1AbCdEfGhJ%2F/);
  assert.equal(parseVideoUrl("https://m.facebook.com/share/v/9ZyXwV/")!.key, "facebook:share:9ZyXwV");
  assert.equal(parseVideoUrl("https://www.facebook.com/reel/1234567890123")!.key, "facebook:1234567890123");
  // Instagram 공유 주소는 'share'를 사용자 이름으로 잘못 읽지 않고, 풀어야 할 주소로 본다
  const ig = parseVideoUrl("https://www.instagram.com/share/reel/BAabc123XYZ/")!;
  assert.notEqual(ig.provider, "instagram");
  assert.ok(isShortLink(ig.url));
  assert.ok(!isShortLink("https://www.facebook.com/reel/1234567890123"));
});

test("Facebook 릴스는 세로 화면 · 공유 주소가 watch?v=로 풀려도 릴스로 · 자동재생 끔(아이폰)", () => {
  const reel = parseVideoUrl("https://www.facebook.com/reel/1557919485557854/?s=fb")!;
  assert.equal(reel.vertical, true);
  assert.equal(reel.url, "https://www.facebook.com/reel/1557919485557854/");
  assert.match(embedUrl(reel, H), /autoplay=false/);
  assert.match(embedUrl(reel, H), /height=640/);
  // 실제 사례: share/r/1C13DdhEQT → og:url watch/?v=1557919485557854
  const share = parseVideoUrl("https://www.facebook.com/share/r/1C13DdhEQT/")!;
  const merged = mergeResolved(share, parseVideoUrl("https://www.facebook.com/watch/?v=1557919485557854")!);
  assert.equal(merged.key, "facebook:1557919485557854");
  assert.equal(merged.vertical, true);
  assert.equal(merged.url, "https://www.facebook.com/reel/1557919485557854/");
  // 공유 주소가 /share/v/(일반 영상)면 가로 그대로
  const v2 = mergeResolved(parseVideoUrl("https://www.facebook.com/share/v/9ZyXwV/")!, parseVideoUrl("https://www.facebook.com/watch/?v=123456789")!);
  assert.ok(!v2.vertical);
});

test("Threads 게시물·공유 주소", async () => {
  const { isShortLink, pageHint } = await import("./video.ts");
  const post = parseVideoUrl("https://www.threads.com/@buzzfeiten/post/DhWnO3UGeQM?xmt=abc&slof=1")!;
  assert.equal(post.provider, "threads");
  assert.equal(post.key, "threads:DhWnO3UGeQM");
  assert.equal(post.url, "https://www.threads.com/@buzzfeiten/post/DhWnO3UGeQM");
  assert.equal(post.vertical, true);
  assert.equal(embedUrl(post, H), "https://www.threads.com/@buzzfeiten/post/DhWnO3UGeQM/embed");
  assert.equal(parseVideoUrl("https://www.threads.net/@buzzfeiten/post/DhWnO3UGeQM")!.key, "threads:DhWnO3UGeQM");
  const t = parseVideoUrl("https://www.threads.com/t/DhWnO3UGeQM")!;
  assert.equal(t.key, "threads:DhWnO3UGeQM");
  assert.equal(embedUrl(t, H), "https://www.threads.com/t/DhWnO3UGeQM/embed");
  assert.ok(isShortLink(t.url));
  // 실제 사례: threads.com/share/D8Kh7_btK → threads.com/@buzzfeiten/post/DhWnO3UGeQM 로 리디렉션
  const share = parseVideoUrl("https://www.threads.com/share/D8Kh7_btK")!;
  assert.equal(share.provider, "threads");
  assert.equal(share.key, "threads:share:D8Kh7_btK");
  assert.ok(isShortLink(share.url)); // 서버가 원래 게시물 주소로 풀어 봄
  const merged = mergeResolved(share, post);
  assert.equal(merged.key, "threads:DhWnO3UGeQM");
  assert.equal(merged.vertical, true);
  // 프로필 주소는 게시물이 아님
  const prof = parseVideoUrl("https://www.threads.com/@buzzfeiten")!;
  assert.equal(prof.provider, "web");
  assert.equal(pageHint(prof.url)!.canTry, false);
});
