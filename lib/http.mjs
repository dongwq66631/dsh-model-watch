import https from 'node:https';

/**
 * GET JSON with a small retry budget.
 * Uses node:https rather than fetch: Cloudflare-fronted endpoints in front of
 * some providers refuse undici's default fingerprint on some networks.
 */
export function getJson(url, headers = {}, { attempts = 3, timeoutMs = 30000 } = {}) {
  const once = () =>
    new Promise((resolve, reject) => {
      const req = https.get(
        url,
        { headers: { 'user-agent': 'dsh-model-watch/0.1', ...headers } },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (c) => { body += c; });
          res.on('end', () => {
            if (res.statusCode < 200 || res.statusCode >= 300) {
              reject(new Error(`GET ${url} -> HTTP ${res.statusCode}: ${body.slice(0, 200)}`));
              return;
            }
            try { resolve(JSON.parse(body)); } catch { reject(new Error(`GET ${url}: response is not JSON`)); }
          });
        },
      );
      req.setTimeout(timeoutMs, () => req.destroy(new Error(`GET ${url} timed out`)));
      req.on('error', reject);
    });

  return (async () => {
    let last;
    for (let i = 1; i <= attempts; i++) {
      try { return await once(); } catch (e) {
        last = e;
        if (i < attempts) await new Promise((r) => setTimeout(r, 1500 * i));
      }
    }
    throw last;
  })();
}
