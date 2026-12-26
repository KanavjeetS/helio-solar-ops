ARG HELIO_BASE=node:24-bookworm-slim
FROM ${HELIO_BASE}
WORKDIR /srv/helio
RUN mkdir /state && chown node:node /state
COPY --chown=node:node src ./src
COPY --chown=node:node vendor ./vendor
COPY --chown=node:node web ./web
COPY --chown=node:node data/replay.json data/monitor.json ./data/
COPY --chown=node:node package.json ./
ENV MODE=secure HOST=0.0.0.0 PORT=8787 DB_FILE=/state/helio.sqlite IDENTITIES=/run/helio/principals.json
VOLUME ["/state"]
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s CMD node -e "fetch('http://127.0.0.1:8787/readyz').then(x=>process.exit(x.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","src/server.mjs"]
