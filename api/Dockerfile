FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/server ./cmd/server

FROM alpine:3.22
RUN apk add --no-cache ca-certificates && adduser -D -u 10001 app && install -d -o app -g app /data/uploads
COPY --from=build /out/server /usr/local/bin/server
USER app
WORKDIR /data
ENV ADDR=0.0.0.0:8090 UPLOAD_DIR=/data/uploads
EXPOSE 8090
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s CMD wget -q -O /dev/null http://127.0.0.1:8090/api/health
CMD ["server"]
