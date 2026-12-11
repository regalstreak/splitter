# mx.gosplitter.com: inbound mail for `inbox.gosplitter.com`

Cloudflare Email Routing enforces the sender's DMARC policy and **rejects** forwarded bank alerts
whose DKIM breaks in transit (HDFC, ICICI, Axis all publish `p=reject`). Workers can't listen on
port 25, so this small receive-only MX sits in front of the Worker:

```
Gmail/Outlook filter forward ──SMTP──▶ Postfix (mx.gosplitter.com:25, Oracle VM)
   └─ pipe.mjs: mailauth (DKIM/SPF/DMARC/ARC) ──HTTPS, HMAC-signed──▶ POST api.gosplitter.com/inbound/mail
        Worker (inbound-auth.ts isAuthenticViaMx) trusts the From domain if
          1. our own DMARC passes, or
          2. no DMARC record and an aligned DKIM passes, or
          3. the ARC chain validates, its newest seal is google.com / microsoft.com, and that
             forwarder recorded dmarc=pass for the same From domain.
```

Postfix only accepts `t_<20 [a-z0-9]>@inbox.gosplitter.com`, never relays or sends, and drops instead of
bouncing. The pipe only reports; every trust decision is in the Worker (tested in
`apps/server/test/inbound-mx.test.ts` against real mailauth with forged, re-sealed and tampered mail).

## Setup / update

DNS (Cloudflare, `gosplitter.com` zone): `A mx → <vm ip>` (DNS only), `MX in → mx.gosplitter.com`,
`TXT in "v=spf1 -all"`. Firewall: TCP 25 open in the OCI security list **and** iptables.

```sh
rsync -a --delete --exclude node_modules infra/mx/ neil:/tmp/splitter-mx-src/
ssh neil 'cd /tmp/splitter-mx-src && sudo ./setup.sh'
# first run only: copy the generated secret to the Worker
ssh neil "sudo jq -j .secret /etc/splitter-mx/config.json" | npx wrangler secret put MX_INBOUND_SECRET
```

## Operating

- Logs: `journalctl -u postfix@- -o cat | grep splitter-mx` (one line per message: outcome, dmarc, arc, sealer)
- Queue: `sudo mailq`; retry now: `sudo postqueue -f`. Worker/DNS errors are retried for 2 days, then dropped.
- Rotate the secret: delete `/etc/splitter-mx/config.json`, rerun `setup.sh`, then `wrangler secret put` again.
