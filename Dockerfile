FROM alpine:3.25
ARG TARGETARCH
RUN apk add --no-cache chromium tini && addgroup -S awsl && adduser -S -G awsl awsl
WORKDIR /app
COPY dist/awsl-remotex-linux-${TARGETARCH} /usr/local/bin/awsl-remotex
COPY web/dist ./web
RUN mkdir -p /app/data && chown -R awsl:awsl /app
USER awsl
ENV ADDR=:8080 DATABASE_PATH=/app/data/awsl-remotex.db WEB_DIR=/app/web MCP_CHROMIUM_NO_SANDBOX=1
EXPOSE 8080
VOLUME ["/app/data"]
ENTRYPOINT ["/sbin/tini", "-s", "--", "awsl-remotex"]
