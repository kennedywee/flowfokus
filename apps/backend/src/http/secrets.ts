const MIN_SECRET_LENGTH = 32

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export function usableSecret(secret: string | undefined): string | null {
  return secret && secret.trim().length >= MIN_SECRET_LENGTH ? secret : null
}

export function matchesSecret(sent: string | undefined, secret: string | undefined): boolean {
  const expected = usableSecret(secret)
  return Boolean(sent && expected && constantTimeEqual(sent, expected))
}
