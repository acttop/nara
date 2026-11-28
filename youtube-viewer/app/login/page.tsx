export const metadata = { title: "MyTube 로그인" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams;
  return (
    <div className="login">
      <form method="post" action="/api/login" className="panel">
        <div className="brand">
          <img className="logo" src="/logo.svg" alt="" /> MyTube
        </div>
        <p className="muted">비밀번호를 입력해 주세요.</p>
        <input type="password" name="password" placeholder="비밀번호" autoFocus required autoComplete="current-password" />
        {e && <div className="error">{e === "locked" ? "시도 횟수 초과. 10분 후 다시 시도해 주세요." : "비밀번호가 올바르지 않습니다."}</div>}
        <button className="primary">입장</button>
      </form>
    </div>
  );
}
