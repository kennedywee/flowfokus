import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { addMembers, closeGyms, createGym } from '../test/gym.ts'

type Detail = Schemas['MemberDetail']
type Account = Schemas['MemberAccount']

afterEach(closeGyms)

const forget = (gym: Awaited<ReturnType<typeof createGym>>) => gym.gym.exec("DELETE FROM members WHERE name LIKE 'Racer%'")

describe('joining a business from the public site', () => {
  it('opens the account of the member the business already has, and keeps the name staff wrote', async () => {
    const gym = await createGym()
    const [racer] = addMembers(gym, 1, false)
    gym.gym.exec(`UPDATE members SET email = 'Racer0@Example.test' WHERE id = '${racer!.id}'`)
    expect((await gym.member(0)('GET', '/member/account')).code).toBe('member_not_linked')
    const joined = await gym.member(0)<Account>('POST', '/member/join', { name: 'Someone Else' })
    expect(joined).toMatchObject({ status: 200, data: { id: racer!.id, name: 'Racer 0' } })
    expect((await gym.member(0)<Account>('GET', '/member/account')).data.id).toBe(racer!.id)
  })

  it('creates one member for a new person, and asks for the name first', async () => {
    const gym = await createGym()
    addMembers(gym, 1, false)
    forget(gym)
    const before = gym.count('members')
    expect(await gym.member(0)('POST', '/member/join', {})).toMatchObject({ status: 422, code: 'validation_failed' })
    const tries = await Promise.all([1, 2, 3].map(() => gym.member(0)<Account>('POST', '/member/join', { name: ' Ada   Lim ', email: 'other@example.test' })))
    expect(tries.map(({ status }) => status)).toEqual([200, 200, 200])
    expect(tries[0]!.data).toMatchObject({ name: 'Ada Lim', email: 'racer0@example.test', membership: null, entitlements: [] })
    expect(gym.count('members')).toBe(before + 1)
  })

  it('refuses an email that WorkOS did not verify', async () => {
    const gym = await createGym()
    const [racer] = addMembers(gym, 1, false)
    gym.workosUsers.set('user_racer_0', { email: 'racer0@example.test', email_verified: false })
    expect(await gym.member(0)('POST', '/member/join', { name: 'Racer' })).toMatchObject({ status: 422, code: 'email_not_verified' })
    expect(gym.count(`members WHERE id = '${racer!.id}' AND user_id IS NOT NULL`)).toBe(0)
  })

  it('shows staff the email that WorkOS has now, not an older copy', async () => {
    const gym = await createGym()
    const [racer] = addMembers(gym, 1, false)
    gym.gym.exec(`UPDATE members SET email = 'new@example.test' WHERE id = '${racer!.id}'`)
    gym.workosUsers.set('user_racer_0', { email: 'new@example.test', email_verified: true })
    expect((await gym.member(0)('POST', '/member/join', {})).status).toBe(200)
    expect((await gym.staff<Detail>('GET', `/staff/members/${racer!.id}`)).data.linked_email).toBe('new@example.test')
  })

  it('never opens a member that has another sign-in', async () => {
    const gym = await createGym()
    addMembers(gym, 2)
    gym.gym.exec("DELETE FROM members WHERE name = 'Racer 1'")
    gym.workosUsers.set('user_racer_1', { email: 'racer0@example.test', email_verified: true })
    expect(await gym.member(1)('POST', '/member/join', { name: 'Racer' })).toMatchObject({ status: 422, code: 'join_refused' })
  })

  it('keeps an unlinked sign-in out until staff allow it', async () => {
    const gym = await createGym()
    const [racer] = addMembers(gym, 1)
    const path = `/staff/members/${racer!.id}`
    const unlinked = await gym.staff<Detail>('DELETE', `${path}/link`)
    expect(unlinked.data).toMatchObject({ linked_email: null, sign_in_blocked: true })
    expect((await gym.member(0)('POST', '/member/join', { name: 'Racer' })).code).toBe('join_refused')
    expect((await gym.staff<Detail>('POST', `${path}/allow_sign_in`)).data.sign_in_blocked).toBe(false)
    expect((await gym.member(0)<Account>('POST', '/member/join', {})).data.id).toBe(racer!.id)
  })

  it('moves the account to the right person when staff correct the email', async () => {
    const gym = await createGym()
    const [racer] = addMembers(gym, 2)
    gym.gym.exec("DELETE FROM members WHERE name = 'Racer 1'")
    const path = `/staff/members/${racer!.id}`
    await gym.staff('DELETE', `${path}/link`)
    const saved = await gym.staff<Detail>('PATCH', path, { email: ' RACER1@example.test ' })
    expect(saved.data).toMatchObject({ name: 'Racer 0', email: 'racer1@example.test', sign_in_blocked: false })
    expect((await gym.member(1)<Account>('POST', '/member/join', {})).data.id).toBe(racer!.id)
    expect((await gym.member(0)<Account>('POST', '/member/join', { name: 'Racer Zero' })).data.id).not.toBe(racer!.id)
  })

  it('checks the details staff save, and needs members:link', async () => {
    const gym = await createGym()
    const [racer] = addMembers(gym, 2)
    const path = `/staff/members/${racer!.id}`
    expect((await gym.staff('PATCH', path, { email: 'racer1@example.test' })).code).toBe('validation_failed')
    expect((await gym.staff('PATCH', path, { name: '  ' })).code).toBe('validation_failed')
    expect((await gym.staffWith(['members:read'])('PATCH', path, { name: 'New' })).status).toBe(403)
    expect((await gym.staffWith(['members:read'])('POST', `${path}/allow_sign_in`)).status).toBe(403)
    expect((await gym.staff<Detail>('PATCH', path, { name: 'Racer Zero' })).data.name).toBe('Racer Zero')
  })

  it('takes no new people while the public site is not public', async () => {
    const gym = await createGym()
    addMembers(gym, 2, false)
    gym.gym.exec("DELETE FROM members WHERE name = 'Racer 1'")
    gym.directory.exec("UPDATE organizations SET published = 0 WHERE slug = 'chainsaw'")
    expect((await gym.member(1)('POST', '/member/join', { name: 'Racer' })).code).toBe('join_refused')
    expect((await gym.member(0)('POST', '/member/join', {})).status).toBe(200)
  })
})
