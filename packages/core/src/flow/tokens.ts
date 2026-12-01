// Uses Web Crypto so the core stays runtime-independent (Node 20+, Deno, Bun, edge).

const toBase64Url = (bytes: Uint8Array) => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** 256-bit random, URL-safe token for a verification link. */
export function generateLinkToken(): string {
  return toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(32)));
}

/** Tokens are looked up by hash so a leaked database does not leak working links. */
export async function hashLinkToken(token: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Cheap shape check before any database lookup. */
export const isWellFormedLinkToken = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token);
