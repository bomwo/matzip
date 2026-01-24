import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: '15,000원 점심 지도',
  description: '삼성역 주변 15,000원 이하 점심 맛집 지도',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ko">
      <body style={{ margin: 0, padding: 0 }}>{children}</body>
    </html>
  );
}
