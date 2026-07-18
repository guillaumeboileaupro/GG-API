# Build stage
FROM node:20-slim AS build
WORKDIR /workspace

COPY personal-cloud-shared/package.json personal-cloud-shared/tsconfig*.json ./personal-cloud-shared/
COPY personal-cloud-shared/src ./personal-cloud-shared/src
WORKDIR /workspace/personal-cloud-shared
RUN npm install && npm run build

WORKDIR /workspace
COPY personal-cloud-api/package*.json ./personal-cloud-api/
WORKDIR /workspace/personal-cloud-api
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY personal-cloud-api/tsconfig*.json personal-cloud-api/nest-cli.json ./
COPY personal-cloud-api/src ./src

RUN npm run build

# Runtime stage
FROM node:20-slim AS runtime
WORKDIR /workspace/personal-cloud-api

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

COPY --from=build /workspace/personal-cloud-shared/package.json /workspace/personal-cloud-shared/package.json
COPY --from=build /workspace/personal-cloud-shared/dist /workspace/personal-cloud-shared/dist
COPY personal-cloud-api/package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --ignore-scripts; else npm install --omit=dev --ignore-scripts; fi \
  && npx playwright install --with-deps chromium \
  && chmod -R a+rX /ms-playwright

COPY --from=build /workspace/personal-cloud-api/dist ./dist
COPY personal-cloud-api/docker/wait-for-deps.sh /usr/local/bin/wait-for-deps.sh
RUN chmod 755 /usr/local/bin/wait-for-deps.sh

RUN useradd -m appuser
USER appuser

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=5 \
  CMD node -e "require('http').get('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health', (res) => process.exit(res.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1));"

CMD ["/usr/local/bin/wait-for-deps.sh"]
