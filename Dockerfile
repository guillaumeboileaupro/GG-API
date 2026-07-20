# Build stage
FROM node:20-slim AS build
WORKDIR /workspace

COPY GG-Shared/package.json GG-Shared/tsconfig*.json ./GG-Shared/
COPY GG-Shared/src ./GG-Shared/src
WORKDIR /workspace/GG-Shared
RUN npm install && npm run build

WORKDIR /workspace
COPY GG-API/package*.json ./GG-API/
WORKDIR /workspace/GG-API
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY GG-API/tsconfig*.json GG-API/nest-cli.json ./
COPY GG-API/src ./src

RUN npm run build

# Runtime stage
FROM node:20-slim AS runtime
WORKDIR /workspace/GG-API

ENV NODE_ENV=production
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    bash \
    docker.io \
    docker-compose \
    iproute2 \
    procps \
    latexmk \
    texlive-fonts-extra \
    texlive-fonts-recommended \
    texlive-lang-french \
    texlive-latex-base \
    texlive-latex-extra \
    texlive-pictures \
  && rm -rf /var/lib/apt/lists/*

COPY --from=build /workspace/GG-Shared/package.json /workspace/GG-Shared/package.json
COPY --from=build /workspace/GG-Shared/dist /workspace/GG-Shared/dist
COPY GG-API/package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --ignore-scripts; else npm install --omit=dev --ignore-scripts; fi \
  && npx playwright install --with-deps chromium \
  && chmod -R a+rX /ms-playwright

COPY --from=build /workspace/GG-API/dist ./dist
COPY GG-API/docker/wait-for-deps.sh /usr/local/bin/wait-for-deps.sh
RUN chmod 755 /usr/local/bin/wait-for-deps.sh

RUN useradd -m appuser
USER appuser

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=5 \
  CMD node -e "require('http').get('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health', (res) => process.exit(res.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1));"

CMD ["/usr/local/bin/wait-for-deps.sh"]
