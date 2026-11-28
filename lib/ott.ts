// 클라이언트에서도 쓰는 상수 (서버 전용 모듈을 import하지 않도록 분리)
// 구독 설정에 쓰는 한국 주요 OTT (TMDB provider id)
export const OTT_LIST: { id: number; name: string; also?: number[] }[] = [
  { id: 8, name: "넷플릭스", also: [1796] },
  { id: 1883, name: "티빙" },
  { id: 356, name: "웨이브" },
  { id: 337, name: "디즈니+" },
  { id: 97, name: "왓챠" },
  { id: 1881, name: "쿠팡플레이" },
  { id: 350, name: "애플TV+" },
];
