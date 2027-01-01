import { NextRequest, NextResponse } from "next/server";

function decodeEntities(s: string): string {
	return s
		.replace(/&amp;/g, "&")
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">");
}

// Apple Music 플레이리스트 링크에서 곡 목록을 가져옵니다.
// 페이지 HTML의 serialized-server-data JSON에서 title+artistName 쌍을 수집합니다.
export async function GET(req: NextRequest) {
	const url = req.nextUrl.searchParams.get("url")?.trim() ?? "";
	let target: URL;
	try {
		target = new URL(url);
	} catch {
		return NextResponse.json({ error: "올바른 Apple Music 링크를 입력해 주세요." }, { status: 400 });
	}
	if (target.protocol !== "https:" || target.hostname !== "music.apple.com") {
		return NextResponse.json(
			{ error: "Apple Music(music.apple.com) 링크만 가져올 수 있습니다." },
			{ status: 400 },
		);
	}

	let html: string;
	try {
		const res = await fetch(target.toString(), {
			headers: {
				"User-Agent":
					"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
				"Accept-Language": "ko-KR,ko;q=0.9",
			},
			cache: "no-store",
		});
		if (!res.ok) {
			return NextResponse.json(
				{ error: "Apple Music 페이지를 불러오지 못했습니다. (" + res.status + ")" },
				{ status: 502 },
			);
		}
		html = await res.text();
	} catch {
		return NextResponse.json({ error: "Apple Music에 연결하지 못했습니다." }, { status: 502 });
	}

	const rawTitle = decodeEntities(html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? "").trim();
	const name =
		rawTitle
			.replace(/\s*[-–—]\s*(Playlist|플레이리스트)(\s*[-–—].*)?$/i, "")
			.replace(/\s*[-–—]\s*Apple Music$/i, "")
			.trim() || "Apple Music 플레이리스트";

	const script = html.match(
		/<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/,
	);
	if (!script) {
		return NextResponse.json(
			{ error: "플레이리스트 곡 정보를 찾지 못했습니다. 공개 플레이리스트 링크인지 확인해 주세요." },
			{ status: 422 },
		);
	}
	let data: unknown;
	try {
		data = JSON.parse(script[1]);
	} catch {
		return NextResponse.json({ error: "플레이리스트 곡 정보를 읽지 못했습니다." }, { status: 422 });
	}

	const titles: string[] = [];
	const seen = new Set<string>();
	const walk = (node: unknown): void => {
		if (titles.length >= 100 || !node || typeof node !== "object") return;
		if (Array.isArray(node)) {
			for (const item of node) {
				walk(item);
				if (titles.length >= 100) return;
			}
			return;
		}
		const obj = node as Record<string, unknown>;
		const title = typeof obj.title === "string" ? obj.title.trim() : "";
		const artist = typeof obj.artistName === "string" ? obj.artistName.trim() : "";
		if (title && artist) {
			const track = artist + " " + title;
			if (!seen.has(track)) {
				seen.add(track);
				titles.push(track);
			}
		}
		for (const value of Object.values(obj)) {
			walk(value);
			if (titles.length >= 100) return;
		}
	};
	walk(data);

	if (!titles.length) {
		return NextResponse.json(
			{ error: "플레이리스트에서 곡을 찾지 못했습니다. 공개 플레이리스트 링크인지 확인해 주세요." },
			{ status: 422 },
		);
	}
	return NextResponse.json({ name, titles });
}
