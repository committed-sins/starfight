# Highground: static game files + WebSocket relay, no dependencies.
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0
WORKDIR /app

# only what the browser and the server need (no tools docs, no git data)
COPY --chown=root:root package.json index.html manifest.webmanifest ./
COPY --chown=root:root src ./src
COPY --chown=root:root vendor ./vendor
COPY --chown=root:root tools/serve.mjs tools/weekcode.mjs tools/monitor.mjs ./tools/

ARG VERSION=dev
ENV STARFIGHT_VERSION=${VERSION}
LABEL org.opencontainers.image.title="starfight" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.source="https://github.com/committed-sins/starfight"

USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--max-old-space-size=160", "tools/serve.mjs"]
