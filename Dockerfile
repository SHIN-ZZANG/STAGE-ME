# STAGE-ME — VPS 단일 컨테이너 (stage-q 와 같은 방식)
#
# TLS · 도메인(stage-me.app)은 서버의 Nginx 가 맡고, 이 컨테이너는 포트 하나(3000)만 연다.
# 빌드 단계가 없다 — 빌드 없는 정적 HTML + ESM 이라 소스가 곧 실행물이다.

# ---------- 1) 의존성 ----------
FROM node:24-alpine AS deps
WORKDIR /app
# 의존성 파일만 먼저 복사한다. 소스만 바뀌었을 때 이 레이어 캐시가 살아남는다.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# ---------- 2) 실행 ----------
FROM node:24-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
# 컨테이너 안은 언제나 3000 · 0.0.0.0. 127.0.0.1 로 묶이면 컨테이너는 Up 인데 밖에서 접속되지 않는다.
ENV PORT=3000
ENV HOST=0.0.0.0
# alpine 에는 tzdata 가 없어 TZ 만으로는 로컬 시각이 바뀌지 않는다. 로그 시각을 한국 시각으로 맞춘다.
# ffmpeg — 올린 영상 · wav · flac 을 mp3 로 바꾼다(src/lib/media.js). 없으면 곡을 올릴 수 없다.
RUN apk add --no-cache tzdata ffmpeg
ENV TZ=Asia/Seoul

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public
COPY --chown=node:node scripts ./scripts

# 업로드(음원 · 이미지 · 변환 대기 원본) · 로그 폴더. 내용은 compose 의 bind mount 가 채운다.
RUN mkdir -p /app/data /app/logs && chown node:node /app/data /app/logs

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget --spider -q http://localhost:3000/healthz || exit 1

# npm 을 거치지 않고 node 를 PID 1 로 둔다 — npm 이 PID 1 이면 SIGTERM 이 전달되지 않아
# 진행 중 요청 마무리 · DB 풀 닫기가 통째로 건너뛰어진다.
CMD ["node", "src/server.js"]
