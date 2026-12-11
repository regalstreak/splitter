#!/usr/bin/env bash
# Install / update the inbox.gosplitter.com MX on an Ubuntu host. Idempotent; run as root from this
# directory:   sudo ./setup.sh
#
# Needs DNS first:  A mx.gosplitter.com -> this host (not proxied), MX inbox.gosplitter.com -> mx.gosplitter.com
# and TCP 25 open in the cloud firewall + iptables.
set -euo pipefail
cd "$(dirname "$0")"

ENDPOINT="${SPLITTER_MX_ENDPOINT:-https://api.gosplitter.com/inbound/mail}"
HOST=mx.gosplitter.com
CONF_DIR=/etc/splitter-mx
APP_DIR=/opt/splitter-mx

echo "== packages"
export DEBIAN_FRONTEND=noninteractive
echo "postfix postfix/main_mailer_type select No configuration" | debconf-set-selections
echo "postfix postfix/mailname string $HOST" | debconf-set-selections
apt-get install -y -qq postfix postfix-pcre >/dev/null

echo "== service user"
id splitmx >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin splitmx

echo "== pipe"
install -d -m 755 "$APP_DIR"
install -m 644 pipe.mjs package.json "$APP_DIR/"
(cd "$APP_DIR" && npm install --omit=dev --no-audit --no-fund --silent)

echo "== config (secret kept across runs)"
install -d -m 750 -g splitmx "$CONF_DIR"
if [ ! -f "$CONF_DIR/config.json" ]; then
  SECRET=$(openssl rand -hex 32)
  printf '{"endpoint":"%s","secret":"%s","mta":"%s"}\n' "$ENDPOINT" "$SECRET" "$HOST" >"$CONF_DIR/config.json"
  echo "   generated new secret -> set it on the Worker: wrangler secret put MX_INBOUND_SECRET"
fi
chown root:splitmx "$CONF_DIR/config.json"
chmod 640 "$CONF_DIR/config.json"

echo "== TLS certificate"
if [ ! -d /etc/letsencrypt/live/$HOST ]; then
  certbot certonly --webroot -w /var/www/html -d $HOST --non-interactive --agree-tos --register-unsafely-without-email
fi
install -d /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nsystemctl reload postfix\n' >/etc/letsencrypt/renewal-hooks/deploy/postfix-reload
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/postfix-reload

echo "== postfix"
install -m 644 postfix/main.cf /etc/postfix/main.cf
install -m 644 postfix/transport /etc/postfix/transport
install -m 644 postfix/recipient_access /etc/postfix/recipient_access
postmap /etc/postfix/transport
grep -q '^splittermx ' /etc/postfix/master.cf || { echo; cat postfix/master.cf.append; } >>/etc/postfix/master.cf
newaliases
postfix check
systemctl enable postfix >/dev/null 2>&1
systemctl restart postfix
systemctl is-active postfix
echo "done"
