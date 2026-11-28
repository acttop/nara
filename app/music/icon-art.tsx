// 음악 찾기 앱 아이콘: 빨간 그라데이션 위에 흰 음표 + 돋보기
// apple-icon.tsx(홈 화면), icon.tsx(브라우저 탭)에서 공용으로 사용
export function IconArt({ size, rounded }: { size: number; rounded: boolean }) {
  return (
    <div
      style={{
        width: size,
        height: size,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "linear-gradient(145deg, #ff6a7d 0%, #f03a55 45%, #c8133a 100%)",
        borderRadius: rounded ? size * 0.22 : 0,
      }}
    >
      <svg width={size * 0.78} height={size * 0.78} viewBox="0 0 100 100">
        {/* 음표 */}
        <path d="M40 16 L40 62" stroke="#ffffff" strokeWidth="7" strokeLinecap="round" fill="none" />
        <path d="M40 16 C52 20 60 26 62 38 C56 32 50 30 40 30 Z" fill="#ffffff" />
        <ellipse cx="29" cy="64" rx="13" ry="10" transform="rotate(-20 29 64)" fill="#ffffff" />
        {/* 돋보기 */}
        <circle cx="66" cy="64" r="15" stroke="#ffffff" strokeWidth="7" fill="none" />
        <path d="M77 75 L87 85" stroke="#ffffff" strokeWidth="8" strokeLinecap="round" />
      </svg>
    </div>
  );
}
