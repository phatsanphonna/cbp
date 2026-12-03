// Container healthcheck: the sign-in page must answer without a server error.
const scheme = Bun.env.CBP_WEB_TLS_CERT ? 'https' : 'http';
const response = await fetch(`${scheme}://127.0.0.1:3000/signin`, {
  redirect: 'manual',
  // The certificate names the public host, not 127.0.0.1.
  tls: { rejectUnauthorized: false },
  signal: AbortSignal.timeout(4000),
});
process.exit(response.status < 500 ? 0 : 1);
