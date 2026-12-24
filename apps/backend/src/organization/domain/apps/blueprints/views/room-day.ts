export const ROOM_DAY = `import { Avatar, Badge, Button, Card, DayPicker, Dialog, Empty, Grid, Row, Schedule, Stack, Stat, Text, useState } from "flowfokus"

const TONES = { Ready: "good", "In use": "info", "Needs cleaning": "warning", Closed: "neutral" }
const STEPS = { start: "Start", finish: "Finish", clean: "Mark as clean" }

export default function RoomDay({ entries, records, today, now, app }) {
  const [day, setDay] = useState(today)
  const [openId, setOpenId] = useState(null)
  const clients = new Map(records.clients.map((client) => [client.id, client.values]))
  const treatments = new Map(records.treatments.map((treatment) => [treatment.id, treatment.values]))
  const marks = {}
  for (const { values } of entries) marks[values.date] = (marks[values.date] ?? 0) + 1
  const sessions = entries.filter(({ values }) => values.date === day)
  const bookingsOf = ({ id }) => records.bookings.filter(({ values }) => values.session === id)
  const roomOf = ({ values }) => treatments.get(values.program)?.room || "No room"
  const rooms = records.rooms.filter(({ values }) => values.status !== "Closed")
  const names = [...new Set([...rooms.map(({ name }) => name), ...sessions.map(roomOf)])]
  const items = sessions.map((session) => {
    const booked = bookingsOf(session)
    const here = booked.length > 0 && booked.every(({ values }) => values.status === "Here")
    return {
      id: session.id,
      column: roomOf(session),
      start: session.values.time,
      end: session.values.ends,
      title: booked.map(({ name }) => name).join(", ") || (session.values.booked > 0 ? "Booked" : "Free"),
      text: session.values.name,
      tone: here ? "good" : booked.length > 0 || session.values.booked > 0 ? "info" : "neutral",
    }
  })
  const booked = sessions.flatMap(bookingsOf)
  const next = day === today ? sessions.filter((session) => session.values.time > now && bookingsOf(session).length > 0).sort((a, b) => (a.values.time < b.values.time ? -1 : 1))[0] : undefined
  const chosen = sessions.find(({ id }) => id === openId)

  return (
    <Stack gap={5}>
      <DayPicker label="Day" value={day} today={today} days={7} marks={marks} onChange={setDay} />
      <Row gap={6} align="start">
        <Stat label="Appointments" value={booked.length} />
        <Stat label="Here" value={booked.filter(({ values }) => values.status === "Here").length} tone="good" />
        {next ? <Stat label="Next" value={next.values.time} hint={next.values.name} /> : null}
      </Row>
      <Grid min={200} gap={2}>
        {rooms.map((room) => (
          <Card key={room.id} label={room.name}>
            <Row justify="between">
              <Text strong>{room.name}</Text>
              <Badge tone={TONES[room.values.status]}>{room.values.status}</Badge>
            </Row>
            {room.actions.filter((id) => STEPS[id]).map((id) => (
              <Button key={id} label={STEPS[id] + " " + room.name} onClick={() => app.run(room, id)}>{STEPS[id]}</Button>
            ))}
          </Card>
        ))}
        {records.rooms.length === 0 ? <Empty title="No rooms yet" action={<Button icon="add" onClick={() => app.add("rooms", { status: "Ready" })}>Add a room</Button>} /> : null}
      </Grid>
      {sessions.length > 0
        ? <Schedule label="Rooms" from="09:00" to="18:00" now={day === today ? now : undefined} columns={names.map((name) => ({ id: name, title: name }))} items={items} onOpen={setOpenId} />
        : <Empty title="No treatments on this day" action={<Button icon="calendar" onClick={() => app.goTo("calendar")}>Open the calendar</Button>} />}
      <Dialog open={Boolean(chosen)} title={chosen ? chosen.values.time + " " + chosen.values.name : ""} onClose={() => setOpenId(null)}
        footer={<Button icon="calendar" onClick={() => app.open(chosen)}>Open appointment</Button>}>
        {chosen && bookingsOf(chosen).length === 0 ? <Text muted>Nobody is booked</Text> : null}
        {(chosen ? bookingsOf(chosen) : []).map((booking) => {
          const { pressure, avoid } = clients.get(booking.values.member) ?? {}
          return (
            <Stack key={booking.id} gap={3}>
              <Row justify="between">
                <Row><Avatar name={booking.name} /><Text strong>{booking.name}</Text></Row>
                {booking.values.status === "Here" ? <Badge tone="good">Here</Badge>
                  : booking.values.date === today ? <Button variant="primary" onClick={() => app.checkIn(booking)}>Check in</Button> : null}
              </Row>
              {pressure ? <Text>{pressure + " pressure"}</Text> : null}
              {avoid ? <Card tone="warning" title="Avoid"><Text>{avoid}</Text></Card> : null}
            </Stack>
          )
        })}
      </Dialog>
    </Stack>
  )
}
`
