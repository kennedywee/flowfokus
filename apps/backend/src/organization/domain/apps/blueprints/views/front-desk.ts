// WHY: Each business marks other people, so it gives its own function `noteOf`, written as code of the view.
export const frontDesk = (noteOf: string) => `import { Avatar, Badge, Button, Card, DayPicker, Empty, Input, Progress, Ring, Row, Stack, Style, Text, Title, useState } from "flowfokus"

const css = ".desk { display: grid; grid-template-columns: minmax(260px, 340px) minmax(0, 1fr); gap: 16px; align-items: start; }"
  + ".class { display: flex; align-items: center; gap: 12px; width: 100%; padding: 12px; border: 1px solid var(--color-line); border-radius: 14px; background: var(--color-surface); color: inherit; font: inherit; text-align: start; cursor: pointer; transition: border-color 150ms, transform 150ms; }"
  + ".class:hover { border-color: var(--color-ink-3); }"
  + ".class:active { transform: scale(0.99); }"
  + ".chosen { border-color: var(--color-ink); box-shadow: 0 0 0 1px var(--color-ink); }"
  + ".past { opacity: 0.6; }"
  + ".grow { flex: 1; min-width: 0; display: grid; gap: 2px; }"
  + ".people { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }"
  + ".person { display: flex; align-items: center; gap: 10px; padding: 10px; border: 1px solid var(--color-line); border-radius: 12px; transition: background-color 200ms, border-color 200ms; }"
  + ".here { background: var(--color-good-wash); border-color: var(--color-good-line); }"
  + ".found { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }"
  + "@media (max-width: 860px) { .desk { grid-template-columns: minmax(0, 1fr); } }"

const noteOf = ${noteOf}

const endOf = ({ time, ends }) => (ends > time ? ends : "24:00")

export default function FrontDesk({ entries, records, today, now, app }) {
  const [day, setDay] = useState(today)
  const [picked, setPicked] = useState(null)
  const [search, setSearch] = useState("")
  const members = new Map(records.members.map((member) => [member.id, member]))
  const programs = new Map(records.programs.map((program) => [program.id, program]))
  const marks = {}
  for (const { values } of entries) marks[values.date] = (marks[values.date] ?? 0) + 1
  const classes = entries.filter(({ values }) => values.date === day).sort((a, b) => (a.values.time < b.values.time ? -1 : 1))
  const isPast = ({ values }) => day === today && endOf(values) <= now
  const isOn = ({ values }) => day === today && values.time <= now && endOf(values) > now
  const chosen = classes.find(({ id }) => id === picked) ?? classes.find((item) => !isPast(item)) ?? classes[0]
  const peopleOf = (session) => records.bookings.filter(({ values }) => values.session === session.id)
  const people = chosen ? peopleOf(chosen) : []
  const arrived = people.filter(({ values }) => values.status === "Here").length

  const text = search.trim().toLowerCase()
  const found = text ? records.members.filter(({ name }) => name.toLowerCase().includes(text)).slice(0, 6) : []
  const bookingToday = (member) => {
    const own = records.bookings.filter(({ values }) => values.member === member.id && values.date === today)
    return own.find(({ values }) => values.status !== "Here") ?? own[0]
  }

  const CheckIn = ({ booking }) =>
    booking.values.status === "Here" ? <Badge tone="good">Here</Badge>
      : booking.values.date === today ? <Button variant="primary" label={"Check in " + booking.name} onClick={() => app.checkIn(booking)}>Check in</Button>
      : null

  return (
    <Stack gap={5}>
      <Style css={css} />
      <Input label="Find a member" hideLabel type="search" placeholder="Find a member" value={search} onChange={setSearch} />
      {text ? (
        <Card label="Members found">
          {found.length === 0 ? <Row justify="between"><Text muted>No member with this name</Text><Button icon="add" onClick={() => app.goTo("new_member")}>New member</Button></Row> : null}
          <ul className="found">
            {found.map((member) => {
              const booking = bookingToday(member)
              const note = noteOf(member.values, programs.get(booking?.values.program)?.values ?? {}, today)
              return (
                <li key={member.id} className="person">
                  <Avatar name={member.name} />
                  <div className="grow">
                    <Text strong>{member.name}</Text>
                    <Text size="sm" muted>{booking ? booking.values.time + " · " + (booking.names.program ?? "") : member.values.plan ?? "Not booked today"}</Text>
                  </div>
                  {note ? <Badge tone={note.tone}>{note.text}</Badge> : null}
                  {booking ? <CheckIn booking={booking} /> : null}
                  <Button variant="ghost" icon="right" label={"Open " + member.name} onClick={() => app.open(member)} />
                </li>
              )
            })}
          </ul>
        </Card>
      ) : null}
      <DayPicker label="Day" value={day} today={today} days={7} marks={marks} onChange={(next) => { setDay(next); setPicked(null) }} />
      {chosen ? (
        <div className="desk">
          <Stack gap={2}>
            {classes.map((item) => (
              <button key={item.id} aria-pressed={item.id === chosen.id} className={"class" + (item.id === chosen.id ? " chosen" : "") + (isPast(item) ? " past" : "")} onClick={() => setPicked(item.id)}>
                <Ring label={"Booked in " + item.name} value={item.values.booked} max={item.values.capacity} size={48} tone={item.values.free > 0 ? "neutral" : "good"} />
                <span className="grow">
                  <Text strong>{item.values.name}</Text>
                  <Text size="sm" muted>{item.values.time + " to " + item.values.ends}</Text>
                </span>
                {isOn(item) ? <Badge tone="info">Now</Badge> : null}
              </button>
            ))}
          </Stack>
          <Card label={chosen.values.name}>
            <Row justify="between">
              <Stack gap={1}>
                <Title size="xl">{chosen.values.name}</Title>
                <Text muted>{[chosen.values.time + " to " + chosen.values.ends, chosen.values.location].filter(Boolean).join(" · ")}</Text>
              </Stack>
              <Button icon="calendar" onClick={() => app.open(chosen)}>Open class</Button>
            </Row>
            {people.length > 0 ? (
              <Stack gap={1}>
                <Text size="sm" muted>{arrived + " of " + people.length + " here"}</Text>
                <Progress label="Here" value={arrived} max={people.length} tone="good" />
              </Stack>
            ) : null}
            {people.length === 0 ? <Empty title="Nobody is booked" action={<Button icon="add" onClick={() => app.open(chosen)}>Book someone</Button>} /> : null}
            <ul className="people">
              {people.map((booking) => {
                const member = members.get(booking.values.member)
                const note = member ? noteOf(member.values, programs.get(chosen.values.program)?.values ?? {}, today) : null
                return (
                  <li key={booking.id} className={booking.values.status === "Here" ? "person here" : "person"}>
                    <Avatar name={booking.name} />
                    <span className="grow">
                      <Text strong>{booking.name}</Text>
                      {note ? <Text size="sm" tone={note.tone}>{note.text}</Text> : null}
                    </span>
                    <CheckIn booking={booking} />
                  </li>
                )
              })}
            </ul>
          </Card>
        </div>
      ) : (
        <Empty title="No classes on this day" action={<Button icon="calendar" onClick={() => app.goTo("calendar")}>Open the calendar</Button>} />
      )}
    </Stack>
  )
}
`
