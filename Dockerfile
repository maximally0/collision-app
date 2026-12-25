# syntax=docker/dockerfile:1
# Build in a separate stage. Only the static, local-first app ships in the image.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /source
COPY package.json package-lock.json ./
# Browser inference ships the WASM/WebGPU runtimes. Skip the optional Linux
# Node CUDA accelerator download performed by the transitive package installer.
RUN ONNXRUNTIME_NODE_INSTALL=skip npm ci --no-fund --no-audit
COPY . .
RUN npm run build

FROM nginx:alpine@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8
LABEL org.opencontainers.image.title="Collision" \
      org.opencontainers.image.description="Read, listen and focus at your own pace" \
      org.opencontainers.image.source="https://github.com/maximally0/collision-app" \
      org.opencontainers.image.licenses="GPL-3.0-or-later"
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /source/dist/ /srv/collision/
COPY LICENSE /srv/collision/LICENSE.txt
USER nginx
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 --start-period=5s \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/app/ || exit 1
ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
