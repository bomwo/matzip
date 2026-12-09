# 🍚 15,000원 점심 지도

삼성역 주변 15,000원 이하 점심 맛집 관리 지도

## 기능

- 🗺️ 카카오맵 기반 지도
- 📍 음식점 추가/수정/삭제
- 🏷️ 카테고리, 가격, 메뉴, 평점, 메모
- ✅ 방문 체크
- 🔍 검색 & 필터

## 배포 방법

### 1. GitHub에 푸시

```bash
git init
git add .
git commit -m "Initial commit"
git remote add origin https://github.com/your-username/lunch-map.git
git push -u origin main
```

### 2. Vercel 배포

1. [vercel.com](https://vercel.com) 접속
2. "Import Project" → GitHub 레포 선택
3. 배포 완료!

### 3. Vercel KV 설정

1. Vercel 프로젝트 대시보드 → **Storage** 탭
2. **Create Database** → **KV** 선택
3. 데이터베이스 이름 입력 후 생성
4. **Connect to Project** 클릭
5. 자동으로 환경변수가 설정됨

### 4. 카카오 API 키 설정

1. [developers.kakao.com](https://developers.kakao.com) 접속
2. 애플리케이션 추가하기
3. **앱 키** → **JavaScript 키** 복사
4. **플랫폼** → **Web** 추가 → 배포된 Vercel URL 등록
   - 예: `https://your-project.vercel.app`
5. Vercel 프로젝트 → **Settings** → **Environment Variables**
6. `NEXT_PUBLIC_KAKAO_JS_KEY` 추가

### 5. 재배포

Settings에서 환경변수 추가 후 **Redeploy** 필요

### 6. (선택) 외부 API 연결

키를 넣은 것만 켜지고, 하나도 없어도 앱은 그대로 동작합니다. 변수 설명은 `.env.example`에 있습니다.

| 기능 | 환경변수 | 하는 일 |
|---|---|---|
| 주변 후보 자동 수집 | `KAKAO_REST_API_KEY` | 반경 안 음식점을 모아 "새로 찾은 곳" 후보로 저장. 등록된 장소엔 카카오맵 링크를 붙임 |
| 구글 평점·영업시간 | `GOOGLE_PLACES_API_KEY` | 구글 평점을 추천의 기본 평점으로 쓰고, 지금 닫힌 곳은 추천에서 뺌 (유료, 하루 15건까지만 호출) |
| 블로그 후기 수 | `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` | 블로그 언급 수를 인기도로 반영 |
| 날씨 | `KMA_SERVICE_KEY` | 비·추위엔 가까운 곳과 국물, 더위엔 시원한 메뉴를 올림 |

카카오·구글·네이버는 하루 한 번 `/api/cron/refresh`가 갱신합니다(`vercel.json`, 매일 10:30 KST). `CRON_SECRET`을 설정해야 돌고, 처음 한 번은 직접 호출하면 바로 채워집니다.

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://your-project.vercel.app/api/cron/refresh
```

구글 정보는 약관에 맞춰 30일이 지나면 지우고, 화면에 출처(Google)를 표시합니다.

## 로컬 개발

```bash
# 의존성 설치
npm install

# 환경변수 설정 (카카오 키만 필요!)
cp .env.example .env.local
# NEXT_PUBLIC_KAKAO_JS_KEY=your_key 입력

# 개발 서버 실행
npm run dev

# 테스트 (Node 22.6 이상)
npm test
```

http://localhost:3000 에서 확인

> 💡 **로컬에서는 KV 없이 자동으로 `data/places.json` 파일에 저장됩니다!**
> Vercel 배포 후 KV 연결하면 자동으로 KV 사용으로 전환됨

## 기술 스택

- Next.js 14 (App Router)
- Vercel KV (Redis)
- 카카오맵 SDK
- TypeScript
