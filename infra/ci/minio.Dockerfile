# CI only. Build from upstream sources on clean runners.
FROM golang:1.25-bookworm@sha256:3b4a11519ad929d1e1d261a12cff056f0c85b735253d7d861346b9c6f8b36437 AS build
ENV CGO_ENABLED=0 GOBIN=/out
RUN go install -trimpath -ldflags="-s -w" github.com/minio/minio@v0.0.0-20251015172955-9e49d5e7a648 \
    && go install -trimpath -ldflags="-s -w" github.com/minio/mc@v0.0.0-20250813083541-7394ce0dd2a8

FROM alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f
RUN apk add --no-cache curl ca-certificates
COPY --from=build /out/ /usr/bin/
ENTRYPOINT ["minio"]
CMD ["server", "/data"]
