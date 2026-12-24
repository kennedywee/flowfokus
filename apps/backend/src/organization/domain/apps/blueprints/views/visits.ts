// WHY: Golf has rounds and a spa has visits, so each business gives its own words.
export const visits = (words: { one: string; many: string }) => `import { Badge, Button, Row, Stack, Stat, Style, Text } from "flowfokus"

const WORDS = ${JSON.stringify(words)}
const WEEKS = 16
const DAY = 86400000

const css = ".visits { display: grid; grid-template-columns: minmax(0, auto) minmax(220px, 1fr); gap: 24px; align-items: start; }"
  + ".weeks { display: grid; grid-auto-flow: column; grid-template-rows: repeat(7, 14px); grid-auto-columns: 14px; gap: 4px; overflow-x: auto; }"
  + ".day { border-radius: 4px; background: var(--color-well); }"
  + ".came { background: var(--color-good); }"
  + ".booked { background: transparent; border: 2px solid var(--color-good); }"
  + ".today { outline: 2px solid var(--color-ink); outline-offset: 1px; }"
  + ".next { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }"
  + ".booking { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 8px 12px; border: 1px solid var(--color-line); border-radius: 12px; background: var(--color-surface); }"
  + ".grow { flex: 1; min-width: 0; display: grid; }"
  + "@media (max-width: 760px) { .visits { grid-template-columns: minmax(0, 1fr); } }"

const at = (day) => Date.parse(day + "T00:00:00Z")
const dayOf = (time) => new Date(time).toISOString().slice(0, 10)
const mondayOf = (time) => time - ((new Date(time).getUTCDay() + 6) % 7) * DAY
const say = (day) => new Date(at(day)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })

export default function Visits({ entries, today, app }) {
  const came = new Set(entries.filter(({ values }) => values.status === "Here").map(({ values }) => values.date))
  const booked = new Set(entries.filter(({ values }) => values.status === "Booked" && values.date >= today).map(({ values }) => values.date))
  const thisWeek = mondayOf(at(today))
  const first = thisWeek - (WEEKS - 2) * 7 * DAY
  const days = Array.from({ length: WEEKS * 7 }, (_, index) => dayOf(first + index * DAY))
  const cameInWeek = (monday) => Array.from({ length: 7 }, (_, index) => dayOf(monday + index * DAY)).some((day) => came.has(day))
  let week = cameInWeek(thisWeek) ? thisWeek : thisWeek - 7 * DAY
  let streak = 0
  while (cameInWeek(week)) { streak += 1; week -= 7 * DAY }
  const last = [...came].sort().at(-1)
  const month = [...came].filter((day) => day.slice(0, 7) === today.slice(0, 7)).length
  const next = entries
    .filter(({ values }) => values.date >= today)
    .sort((a, b) => ((a.values.date + a.values.time) < (b.values.date + b.values.time) ? -1 : 1))
    .slice(0, 4)
  const count = days.filter((day) => came.has(day)).length

  return (
    <div className="visits">
      <Style css={css} />
      <Stack gap={3}>
        <div className="weeks" role="img" aria-label={count + " " + (count === 1 ? WORDS.one : WORDS.many) + " in " + (WEEKS - 1) + " weeks"}>
          {days.map((day) => (
            <span key={day} title={say(day)} className={"day" + (came.has(day) ? " came" : booked.has(day) ? " booked" : "") + (day === today ? " today" : "")} />
          ))}
        </div>
        <Row gap={5}>
          <Stat label="This month" value={month} />
          <Stat label="Weeks in a row" value={streak} tone={streak >= 4 ? "good" : "neutral"} />
          <Stat label="Last here" value={last ? (last === today ? "Today" : say(last)) : "Never"} tone={last ? "neutral" : "warning"} />
        </Row>
      </Stack>
      {next.length === 0 ? <Text muted>Nothing booked</Text> : (
        <ul className="next">
          {next.map((booking) => (
            <li key={booking.id} className="booking">
              <span className="grow">
                <Text strong>{booking.names.program ?? "Booked"}</Text>
                <Text size="sm" muted>{(booking.values.date === today ? "Today" : say(booking.values.date)) + ", " + booking.values.time}</Text>
              </span>
              {booking.values.status === "Here" ? <Badge tone="good">Here</Badge>
                : booking.values.date === today ? <Button variant="primary" label={"Check in to " + (booking.names.program ?? "this")} onClick={() => app.checkIn(booking)}>Check in</Button>
                : <Button label={"Open " + (booking.names.program ?? "this")} onClick={() => app.open(booking)}>Open</Button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
`
