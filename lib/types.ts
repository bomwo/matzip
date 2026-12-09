export interface Comment {
  id: string;
  text: string;
  createdAt: string;
}

// 한 사람이 한 번 다녀온 기록
export interface Visit {
  id: string;
  nickname: string;
  verdict: 'up' | 'down';
  createdAt: string;
}

// 한 사람당 하나만 유지되는 평점 (다시 매기면 덮어씀)
export interface Rating {
  nickname: string;
  score: number;
  updatedAt: string;
}

export interface Place {
  id: string;
  name: string;
  category: string;
  price: number | null;
  menu: string;
  address: string;
  lat: number;
  lng: number;
  // 등록할 때 매긴 평점. 집계에서는 한 표로 센다.
  rating: number | null;
  memo: string;
  visited: boolean;
  createdAt: string;
  comments?: Comment[];
  visits?: Visit[];
  ratings?: Rating[];
}
