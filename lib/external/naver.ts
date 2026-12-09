// 네이버 검색 API - 블로그
// https://developers.naver.com/docs/serviceapi/search/blog/blog.md
const ENDPOINT = 'https://openapi.naver.com/v1/search/blog.json';

type FetchFn = typeof fetch;

// 같은 이름의 다른 지점이 섞이지 않게 동네 이름을 붙여 찾는다
export function blogQuery(name: string, area: string): string {
  return `"${name}" ${area}`;
}

export async function blogCount(
  name: string,
  area: string,
  clientId: string,
  clientSecret: string,
  fetchFn: FetchFn = fetch
): Promise<number> {
  const params = new URLSearchParams({ query: blogQuery(name, area), display: '1' });
  const res = await fetchFn(`${ENDPOINT}?${params}`, {
    headers: { 'X-Naver-Client-Id': clientId, 'X-Naver-Client-Secret': clientSecret },
  });
  if (!res.ok) throw new Error(`Naver blog search failed: ${res.status}`);
  const data: { total?: number } = await res.json();
  return data.total ?? 0;
}
