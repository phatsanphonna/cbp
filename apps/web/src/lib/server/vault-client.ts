import createVault from 'node-vault';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

// node-vault otherwise sends local Vault requests through inherited proxy settings.
const directRequest = {
  defaults:
    () =>
    (options: {
      uri: string;
      method: string;
      headers: Record<string, string>;
      json?: unknown;
      timeout?: number;
      ca?: Buffer;
    }) =>
      new Promise((resolve, reject) => {
        const url = new URL(options.uri);
        const payload = options.json === undefined ? undefined : JSON.stringify(options.json);
        const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
          url,
          {
            method: options.method,
            ca: options.ca,
            rejectUnauthorized: true,
            headers: {
              ...options.headers,
              ...(payload ? { 'content-type': 'application/json' } : {}),
            },
          },
          (response) => {
            const chunks: Buffer[] = [];
            let size = 0;
            response.on('data', (chunk: Buffer) => {
              size += chunk.length;
              if (size > 1024 * 1024) response.destroy(new Error('Vault response too large'));
              else chunks.push(chunk);
            });
            response.on('error', reject);
            response.on('end', () => {
              try {
                const text = Buffer.concat(chunks).toString('utf8');
                resolve({
                  statusCode: response.statusCode,
                  request: { path: url.pathname },
                  body: text ? JSON.parse(text) : null,
                });
              } catch (error) {
                reject(error);
              }
            });
          },
        );
        request.setTimeout(options.timeout ?? 5000, () =>
          request.destroy(new Error('Vault request timed out')),
        );
        request.on('error', reject);
        request.end(payload);
      }),
};

export function createVaultClient(endpoint: string, token: string, ca?: Buffer) {
  const address = new URL(endpoint);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname);
  if (
    address.username ||
    address.password ||
    (address.protocol !== 'https:' && !(address.protocol === 'http:' && loopback))
  )
    throw new Error('Vault requires HTTPS outside loopback.');
  return createVault({
    endpoint,
    token,
    debug: () => {},
    requestOptions: { timeout: 5000, strictSSL: true, ca },
    ...(loopback || address.hostname === 'vault' ? { 'request-promise': directRequest } : {}),
  });
}
