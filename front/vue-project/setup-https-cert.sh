#!/usr/bin/env bash
set -euo pipefail

CERT_DIR="/home/super/ssl"
KEY_FILE="$CERT_DIR/server.key"
CERT_FILE="$CERT_DIR/server.crt"

if [[ "${EUID}" -ne 0 ]]; then
  echo "请使用 sudo 执行此脚本，例如：sudo bash front/vue-project/setup-https-cert.sh" >&2
  exit 1
fi

if ! command -v openssl >/dev/null 2>&1; then
  echo "未找到 openssl，请先在服务器安装 OpenSSL。" >&2
  exit 1
fi

if [[ -e "$KEY_FILE" || -e "$CERT_FILE" ]]; then
  echo "目标证书文件已存在，脚本不会覆盖：" >&2
  [[ ! -e "$KEY_FILE" ]] || echo "  $KEY_FILE" >&2
  [[ ! -e "$CERT_FILE" ]] || echo "  $CERT_FILE" >&2
  echo "请先备份或移走现有文件，再重新运行脚本。" >&2
  exit 1
fi

read -r -p "请输入用户访问前端时使用的服务器 IPv4 地址或域名：" HOST_IDENTITY
if [[ -z "$HOST_IDENTITY" || "$HOST_IDENTITY" == *[[:space:]/]* ]]; then
  echo "请输入有效的 IPv4 地址或域名。" >&2
  exit 1
fi

if [[ "$HOST_IDENTITY" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  IFS='.' read -r -a octets <<< "$HOST_IDENTITY"
  for octet in "${octets[@]}"; do
    if (( 10#$octet > 255 )); then
      echo "IPv4 地址无效：$HOST_IDENTITY" >&2
      exit 1
    fi
  done
  SAN_ENTRY="IP:$HOST_IDENTITY"
elif [[ "$HOST_IDENTITY" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]]; then
  SAN_ENTRY="DNS:$HOST_IDENTITY"
else
  echo "请输入有效的 IPv4 地址或域名。" >&2
  exit 1
fi

umask 077
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout "$TEMP_DIR/server.key" \
  -out "$TEMP_DIR/server.crt" \
  -subj "/CN=$HOST_IDENTITY" \
  -addext "subjectAltName=$SAN_ENTRY"

install -d -m 755 "$CERT_DIR"
install -m 600 "$TEMP_DIR/server.key" "$KEY_FILE"
install -m 644 "$TEMP_DIR/server.crt" "$CERT_FILE"

echo
echo "已生成 HTTPS 证书："
echo "  私钥：$KEY_FILE"
echo "  证书：$CERT_FILE"
openssl x509 -in "$CERT_FILE" -noout -dates -ext subjectAltName
echo
echo "当前前端配置已指向这两个路径。自签名证书可能会触发浏览器信任提示。"
