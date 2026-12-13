import { safeNext } from "@/lib/auth";

export const metadata = { title: "VidBox 로그인" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ e?: string; next?: string }> }) {
  const { e, next } = await searchParams;
  return (
    <div className="login">
      <form method="post" action="/api/login" className="loginbox">
        <div className="loginbrand">🎬 VidBox</div>
        <p>비밀번호를 입력해 주세요.</p>
        <input type="hidden" name="next" value={safeNext(next)} />
        <input
          type="password"
          name="password"
          placeholder="비밀번호"
          aria-label="비밀번호"
          autoFocus
          required
          autoComplete="current-password"
        />
        {e && (
          <p className="error" role="alert">
            {e === "locked" ? "시도 횟수를 넘었습니다. 10분 뒤 다시 시도해 주세요." : "비밀번호가 맞지 않습니다."}
          </p>
        )}
        <button className="primary">열기</button>
      </form>
    </div>
  );
}
