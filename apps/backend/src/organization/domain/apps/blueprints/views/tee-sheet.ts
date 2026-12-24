export const TEE_SHEET = `import { Avatar, Badge, Button, DayPicker, Dialog, Empty, Row, Stack, Stat, Style, Tabs, Text, useState } from "flowfokus"

const css = ".sheet { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }"
  + ".tee { display: grid; grid-template-columns: 64px minmax(0, 1fr); align-items: center; gap: 12px; padding: 8px 12px; border: 1px solid var(--color-line); border-radius: 14px; background: var(--color-surface); }"
  + ".next { border-color: var(--color-ink); }"
  + ".past { opacity: 0.55; }"
  + ".time { min-height: 44px; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: start; cursor: pointer; font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }"
  + ".time:hover { text-decoration: underline; }"
  + ".slots { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(112px, 100%), 1fr)); gap: 6px; }"
  + ".slot { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 44px; padding: 6px 10px; border: 1px solid var(--color-line); border-radius: 10px; background: var(--color-well); color: inherit; font: inherit; text-align: start; cursor: pointer; transition: border-color 150ms, background-color 200ms; }"
  + ".slot:hover { border-color: var(--color-ink-3); }"
  + ".here { background: var(--color-good-wash); border-color: var(--color-good-line); }"
  + ".free { justify-content: center; border-style: dashed; background: transparent; color: var(--color-ink-2); }"

const MOST_SLOTS = 8
const endOf = ({ time, ends }) => (ends > time ? ends : "24:00")

export default function TeeSheet({ entries, records, today, now, app }) {
  const courses = records.programs.filter(({ values }) => values.course)
  const [day, setDay] = useState(today)
  const [course, setCourse] = useState(courses[0]?.id ?? "")
  const [playerId, setPlayerId] = useState(null)
  const members = new Map(records.members.map((member) => [member.id, member]))
  const times = entries.filter(({ values }) => values.program === course)
  const marks = {}
  for (const { values } of times) marks[values.date] = (marks[values.date] ?? 0) + values.booked
  const sheet = times.filter(({ values }) => values.date === day).sort((a, b) => (a.values.time < b.values.time ? -1 : 1))
  const next = day === today ? sheet.find(({ values }) => endOf(values) > now) : undefined
  const free = sheet.reduce((sum, { values }) => sum + values.free, 0)
  const player = records.bookings.find(({ id }) => id === playerId)
  const profile = player ? members.get(player.values.member) : undefined

  if (courses.length === 0) return <Empty title="No program is marked as a golf course" action={<Button onClick={() => app.goTo("programs")}>Open programs</Button>} />
  return (
    <Stack gap={5}>
      <Style css={css} />
      {courses.length > 1 ? <Tabs label="Course" value={course} onChange={setCourse} items={courses.map(({ id, name }) => ({ value: id, label: name }))} /> : null}
      <DayPicker label="Day" value={day} today={today} days={7} marks={marks} onChange={setDay} />
      {sheet.length > 0 ? (
        <Row gap={6}>
          <Stat label="Players" value={sheet.reduce((sum, { values }) => sum + values.booked, 0)} />
          <Stat label="Free spots" value={free} tone={free > 0 ? "good" : "neutral"} />
          {next ? <Stat label="Next tee time" value={next.values.time} /> : null}
        </Row>
      ) : <Empty title="No tee times on this day" action={<Button icon="calendar" onClick={() => app.goTo("calendar")}>Open the calendar</Button>} />}
      <ul className="sheet">
        {sheet.map((tee) => {
          const players = records.bookings.filter(({ values }) => values.session === tee.id)
          const open = Math.min(tee.values.free, Math.max(1, MOST_SLOTS - players.length))
          return (
            <li key={tee.id} className={"tee" + (tee === next ? " next" : "") + (day === today && endOf(tee.values) <= now ? " past" : "")}>
              <button className="time" aria-label={"Open " + tee.values.time} onClick={() => app.open(tee)}>{tee.values.time}</button>
              <div className="slots">
                {players.map((booking) => (
                  <button key={booking.id} className={booking.values.status === "Here" ? "slot here" : "slot"} onClick={() => setPlayerId(booking.id)}>
                    <Avatar name={booking.name} size={24} />
                    <Text>{booking.name}</Text>
                    {members.get(booking.values.member)?.values.handicap !== undefined ? <Text size="sm" muted>{members.get(booking.values.member).values.handicap}</Text> : null}
                  </button>
                ))}
                {tee.values.free > 0 ? Array.from({ length: open }, (_, index) => (
                  <button key={index} className="slot free" aria-label={"Book " + tee.values.time} onClick={() => app.open(tee)}>
                    {tee.values.free > open ? tee.values.free + " free" : "+"}
                  </button>
                )).slice(0, tee.values.free > open ? 1 : open) : null}
              </div>
            </li>
          )
        })}
      </ul>
      <Dialog open={Boolean(player)} title={player?.name ?? ""} onClose={() => setPlayerId(null)}
        footer={<>
          {profile ? <Button onClick={() => app.open(profile)}>Open member</Button> : null}
          {player && player.values.status !== "Here" && player.values.date === today
            ? <Button variant="primary" onClick={async () => { if (await app.checkIn(player)) setPlayerId(null) }}>Check in</Button> : null}
        </>}>
        <Row gap={6}>
          <Stat label="Tee time" value={player?.values.time ?? ""} />
          <Stat label="Handicap" value={profile?.values.handicap ?? "None"} />
        </Row>
        <Row>
          {profile?.values.playing_rights ? <Badge>{profile.values.playing_rights}</Badge> : null}
          {player?.values.status === "Here" ? <Badge tone="good">Here</Badge> : null}
        </Row>
      </Dialog>
    </Stack>
  )
}
`
