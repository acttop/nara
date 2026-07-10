import { Suspense } from "react";
import SearchScreen from "./search-screen";

export default function Page() {
  return (
    <Suspense fallback={<div className="loading">불러오는 중…</div>}>
      <SearchScreen />
    </Suspense>
  );
}
