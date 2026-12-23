import { Predicate } from 'effect'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export const readName = (value: unknown) => (Predicate.isString(value) ? value.trim().replace(/\s+/g, ' ') : '')
export const readEmail = (value: unknown) => (Predicate.isString(value) ? value.trim().toLowerCase() : '')

export function checkDetails({ name, email }: { name: string; email: string }): Record<string, string[]> {
  const errors: Record<string, string[]> = {}
  if (!name) errors.name = ["can't be blank"]
  else if (name.length > 200) errors.name = ['is too long (maximum is 200 characters)']
  if (!email) errors.email = ["can't be blank"]
  else if (email.length > 320 || !EMAIL_RE.test(email)) errors.email = ['is not a valid email address']
  return errors
}
