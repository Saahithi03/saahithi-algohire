# One image for all Node services (they share the workspace + lockfile);
# each compose service picks its own start command.
FROM node:24-alpine
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY services/issuance/package.json services/issuance/
COPY services/verification/package.json services/verification/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund

COPY tsconfig.base.json ./
COPY packages ./packages
COPY services ./services

ENV NODE_ENV=production
