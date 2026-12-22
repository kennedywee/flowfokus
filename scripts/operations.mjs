// Calls the backend's operator endpoints. Without settings it uses the local backend.
const LOCAL = { url: 'http://127.0.0.1:4000', secret: 'local-operations-secret-not-for-production' }
const url = process.env.BACKEND_URL
const secret = process.env.OPERATIONS_SECRET

export async function callOperation(path, query = {}) {
  if (Boolean(url) !== Boolean(secret)) throw new Error('Set both BACKEND_URL and OPERATIONS_SECRET, or neither for the local backend.')
  const target = new URL(path, url ?? LOCAL.url)
  for (const [name, value] of Object.entries(query)) if (value) target.searchParams.set(name, value)
  const response = await fetch(target, {
    method: 'POST',
    headers: { 'Flowfokus-Operations-Secret': secret ?? LOCAL.secret },
  })
  if (!response.ok) throw new Error(`The backend answered ${response.status}: ${await response.text()}`)
  return response.json()
}
