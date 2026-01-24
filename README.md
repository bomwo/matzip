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

## 로컬 개발

```bash
# 의존성 설치
npm install

# 환경변수 설정 (카카오 키만 필요!)
cp .env.example .env.local
# NEXT_PUBLIC_KAKAO_JS_KEY=your_key 입력

# 개발 서버 실행
npm run dev
```

http://localhost:3000 에서 확인

> 💡 **로컬에서는 KV 없이 자동으로 `data/places.json` 파일에 저장됩니다!**
> Vercel 배포 후 KV 연결하면 자동으로 KV 사용으로 전환됨

## 기술 스택

- Next.js 14 (App Router)
- Vercel KV (Redis)
- 카카오맵 SDK
- TypeScript
