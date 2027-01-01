// 링크 정보(제목·메모·플랫폼·주소)를 규칙으로 분류해 폴더를 정한다.
// AI API 키가 없어 키워드 기반이다. 제목에 단서가 없으면 분류하지 않고 폴더 없이 둔다.

export type Classifiable = {
  title: string;
  note?: string;
  provider?: string;
  url?: string;
};

type Category = { folder: string; aliases: string[]; keywords: string[] };

export const AUTO_CATEGORIES: Category[] = [
  {
    folder: "음악",
    aliases: ["music", "노래", "뮤직"],
    keywords: ["뮤직비디오", "music video", "official mv", " mv", "노래", "앨범", "콘서트", "라이브 공연", "플레이리스트", "playlist", "발라드", "힙합", "재즈", "클래식 음악", "커버곡", "cover song", "ost", "싱글 발매", "컴백 무대", "음악방송"],
  },
  {
    folder: "뉴스·시사",
    aliases: ["뉴스", "시사", "news"],
    keywords: ["뉴스", "속보", "시사", "정치", "국회", "대통령", "선거", "경제 뉴스", "증시", "주식 시장", "환율", "금리", "부동산 시장", "브리핑", "기자회견", "뉴스공장", "헤드라인"],
  },
  {
    folder: "스포츠",
    aliases: ["운동 경기", "sports"],
    keywords: ["축구", "야구", "농구", "배구", "골프", "테니스", "배드민턴", "하이라이트 경기", "경기 하이라이트", "월드컵", "올림픽", "k리그", "프리미어리그", "홈런", "골 장면", "스포츠"],
  },
  {
    folder: "요리",
    aliases: ["레시피", "음식", "cooking", "recipe"],
    keywords: ["레시피", "요리", "끓이는 법", "만드는 법", "양념", "김치찌개", "된장찌개", "볶음밥", "파스타", "베이킹", "맛집", "먹방", "쿠킹", "recipe", "cooking"],
  },
  {
    folder: "여행",
    aliases: ["travel", "트래블"],
    keywords: ["여행", "여행지", "숙소 추천", "호텔 리뷰", "항공권", "공항", "관광", "핫플", "맛집 투어", "해외여행", "국내여행", "travel vlog", "여행 브이로그", "일정표"],
  },
  {
    folder: "게임",
    aliases: ["game", "게이밍"],
    keywords: ["게임", "공략", "플레이 영상", "gameplay", "롤 ", "리그 오브 레전드", "배틀그라운드", "마인크래프트", "닌텐도", "플레이스테이션", "스팀 게임", "보스전", "랭크전"],
  },
  {
    folder: "코미디",
    aliases: ["예능", "웃긴", "comedy"],
    keywords: ["코미디", "개그", "웃긴", "예능", "몰카", "몰래카메라", "웃음", "빵터짐", "레전드 웃긴", "comedy", "funny"],
  },
  {
    folder: "IT·개발",
    aliases: ["개발", "it", "테크", "프로그래밍"],
    keywords: ["코드 리뷰", "개발자", "프로그래밍", "소프트웨어", "인공지능", "ai 에이전트", "에이전트", "코딩", "개발", "프론트엔드", "백엔드", "데이터베이스", "알고리즘", "깃허브", "github", "오픈소스", "클라우드", "서버 개발", "앱 개발", "웹 개발"],
  },
  {
    folder: "교육·강의",
    aliases: ["교육", "강의", "공부", "lecture"],
    keywords: ["강의", "강좌", "수업", "공부법", "영어 회화", "토익", "수학", "과학 다큐", "역사 강의", "튜토리얼", "tutorial", "사용법", "설명서", "입문 강좌", "자격증"],
  },
  {
    folder: "영화·드라마",
    aliases: ["영화", "드라마", "movie", "drama"],
    keywords: ["영화", "드라마", "예고편", "trailer", "티저", "명장면", "결말 해석", "영화 리뷰", "드라마 리뷰", "넷플릭스", "시즌 1", "에피소드"],
  },
];

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

function score(hay: string, keywords: string[], weight: number): number {
  let n = 0;
  for (const k of keywords) if (hay.includes(k)) n += weight;
  return n;
}

/**
 * 폴더 이름 하나를 고른다. 못 고르면 null(폴더 없이 둠).
 * 1) 기존 폴더 이름이 제목·메모에 그대로 있으면 그 폴더
 * 2) 카테고리 키워드 점수가 가장 높은 카테고리. 같은 카테고리의 기존 폴더가 있으면 그 이름 사용
 * 잠긴 폴더는 확인 없이 넣지 않도록 후보에서 뺀다.
 */
export function classifyFolder(
  item: Classifiable,
  existingFolders: string[] = [],
  lockedFolders: string[] = [],
): string | null {
  const title = norm(item.title ?? "");
  const note = norm(item.note ?? "");
  if (!title && !note) return null;
  const locked = new Set(lockedFolders);
  const usable = existingFolders.filter((f) => f && !locked.has(f));

  // 1) 기존 폴더 이름 직접 언급 (긴 이름 우선)
  const byLength = [...usable].sort((a, b) => b.length - a.length);
  for (const f of byLength) {
    const name = norm(f);
    if (name.length >= 2 && (title.includes(name) || note.includes(name))) return f;
  }

  // 2) 카테고리 점수
  let best: { cat: Category; points: number } | null = null;
  for (const cat of AUTO_CATEGORIES) {
    const points = score(title, cat.keywords, 2) + score(note, cat.keywords, 1);
    if (points > 0 && (!best || points > best.points)) best = { cat, points };
  }
  if (!best) return null;

  const existing = usable.find((f) => {
    const name = norm(f);
    return name === norm(best!.cat.folder) || best!.cat.aliases.includes(name);
  });
  return existing ?? best.cat.folder;
}

export type OrganizePlan = {
  /** key → 넣을 폴더 */
  assignments: Map<string, string>;
  /** 폴더별 개수 (미리보기용, 많은 순) */
  counts: { folder: string; count: number; isNew: boolean }[];
  /** 분류 못 해 폴더 없이 남는 개수 */
  unclassified: number;
};

/** 폴더 없는 항목만 분류 계획을 세운다. 이미 폴더 있는 항목(잠긴 폴더 포함)은 건드리지 않는다. */
export function planAutoOrganize(
  favorites: (Classifiable & { key: string; folder: string })[],
  existingFolders: string[],
  lockedFolders: string[] = [],
): OrganizePlan {
  const assignments = new Map<string, string>();
  const perFolder = new Map<string, number>();
  let unclassified = 0;
  for (const f of favorites) {
    if (f.folder) continue;
    const folder = classifyFolder(f, existingFolders, lockedFolders);
    if (!folder) {
      unclassified++;
      continue;
    }
    assignments.set(f.key, folder);
    perFolder.set(folder, (perFolder.get(folder) ?? 0) + 1);
  }
  const counts = [...perFolder.entries()]
    .map(([folder, count]) => ({ folder, count, isNew: !existingFolders.includes(folder) }))
    .sort((a, b) => b.count - a.count || a.folder.localeCompare(b.folder, "ko"));
  return { assignments, counts, unclassified };
}
