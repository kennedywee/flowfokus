export const CLIENT_ID = 'client_test_workos'
export const ISSUER = `https://workos.test/user_management/${CLIENT_ID}`
export const JWKS_URL = `https://workos.test/sso/jwks/${CLIENT_ID}`

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function createRsaSigner(kid: string, now: Date) {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const publicJwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as Record<string, unknown>
  const jwks = { keys: [{ kty: 'RSA', kid, alg: 'RS256', n: publicJwk.n, e: publicJwk.e }] }

  async function sign(claims: Record<string, unknown>): Promise<string> {
    const header = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })))
    const nowSec = Math.floor(now.getTime() / 1000)
    const body = toBase64Url(
      new TextEncoder().encode(
        JSON.stringify({
          iss: ISSUER,
          aud: CLIENT_ID,
          sid: 'session_test_1',
          iat: nowSec - 10,
          exp: nowSec + 3600,
          ...claims,
        }),
      ),
    )
    const sig = new Uint8Array(
      await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${header}.${body}`)),
    )
    return `${header}.${body}.${toBase64Url(sig)}`
  }

  return { jwks, sign }
}

let memberSigner: ReturnType<typeof createRsaSigner> | undefined

export async function signInMembers(now: Date) {
  // WHY: The verifier caches the key set, so every test must share one signing key.
  memberSigner ??= createRsaSigner('kid-members', now)
  const signer = await memberSigner
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    new Request(input).url === JWKS_URL
      ? Response.json(signer.jwks)
      : new Response('not found', { status: 404 })) as typeof fetch
  return {
    env: { WORKOS_CLIENT_ID: CLIENT_ID, WORKOS_ISSUER: ISSUER, WORKOS_JWKS_URL: JWKS_URL, WORKOS_API_KEY: 'sk_test_mock' },
    headers: async (userWorkosId: string, extra: Record<string, string> = {}, claims: object = {}) => ({
      Authorization: `Bearer ${await signer.sign({ sub: userWorkosId, ...claims })}`,
      'Flowfokus-Organization': 'chainsaw',
      'Content-Type': 'application/json',
      ...extra,
    }),
    restore: () => {
      globalThis.fetch = originalFetch
    },
  }
}
