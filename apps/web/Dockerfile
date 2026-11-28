# Build the static SPA with Node, serve it with nginx (which also proxies /api/*).
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY services/issuance/package.json services/issuance/
COPY services/verification/package.json services/verification/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY apps/web ./apps/web
RUN npm run build -w @skillpass/web

FROM nginx:1.27-alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
