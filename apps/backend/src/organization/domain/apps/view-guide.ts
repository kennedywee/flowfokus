import { SITE_VIEW_PAGES, VIEW_HOOKS, VIEW_ICONS, VIEW_PAGES } from '@flowfokus/api'

const EXAMPLE = `import { Badge, Button, Card, Dialog, Grid, Row, Stack, Stat, Style, Tabs, Text, useState } from "flowfokus"

const css = \`
  .wall { display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 8px; }
  .door { aspect-ratio: 3 / 4; border: 1px solid var(--color-line); border-radius: 12px; background: var(--color-surface); color: inherit; font: inherit; cursor: pointer; transition: transform 150ms; }
  .door:hover { transform: translateY(-2px); }
  .free { background: var(--color-good-wash); border-color: var(--color-good-line); }
\`

export default function LockerWall({ entries, app }) {
  const [show, setShow] = useState("all")
  const [openId, setOpenId] = useState(null)
  const locker = entries.find(({ id }) => id === openId)
  const shown = entries.filter(({ values }) => show === "all" || values.status === "Free")
  return (
    <Stack gap={4}>
      <Style css={css} />
      <Row justify="between">
        <Stat label="Free" value={entries.filter(({ values }) => values.status === "Free").length} tone="good" />
        <Tabs label="Show" value={show} onChange={setShow} items={[{ value: "all", label: "All" }, { value: "free", label: "Free" }]} />
      </Row>
      <div className="wall">
        {shown.map((entry) => (
          <button key={entry.id} className={entry.values.status === "Free" ? "door free" : "door"} onClick={() => setOpenId(entry.id)}>
            <Text size="lg" strong>{entry.name}</Text>
            <Text size="sm" muted>{entry.names.member ?? entry.values.status}</Text>
          </button>
        ))}
      </div>
      <Dialog open={Boolean(locker)} title={locker ? "Locker " + locker.name : ""} onClose={() => setOpenId(null)}
        footer={locker?.actions.includes("rent") ? <Button onClick={async () => { if (await app.run(locker, "rent")) setOpenId(null) }}>Rent</Button> : null}>
        <Badge tone={locker?.values.status === "Free" ? "good" : "warning"}>{locker?.values.status}</Badge>
      </Dialog>
    </Stack>
  )
}`

export const VIEW_GUIDE = `A view is a screen of the business that you design yourself. It is one React component in TSX. Make it feel like an app made for this work: people click, drag, search, and see the state of things. Do not make another table or form.

In the manifest: views: [{ id: "locker_wall", source: "<the TSX>" }], and a page with a block { kind: "view", title, object_type: "locker", view: "locker_wall", reads: [{ as: "members", object_type: "$members" }] }. filter works as in a table. One view for each page is best. The title of the page already shows, so do not repeat it.

A view can also be a section on the page of a member, a program, or a sale: member_panels: [{ title: "Visits", object_type: "$bookings", reference_field: "member", columns: ["name", "date", "status"], view: "visits", reads: [] }]. Then entries are only those that point at that record, and the component also gets record: the member, the program, or the sale, with its own values. On the page of a member, $bookings and $sales are those of this member, past ones too. A section is short: show the one thing that matters about this person, not a whole page. app.add("entries") fills in the reference_field by itself.

A view can also be a page on the public site, for visitors and members: site_pages: [{ slug: "lockers", title: "Lockers", object_type: "locker", columns: ["number", "status"], view: "locker_map", own_entries: { member_field: "member", columns: ["number", "rented_until"], actions: ["extend"], request: { label: "Ask for a locker", asks: ["rented_until"], sets: [...] } } }]. The component gets { entries, own, signedIn, canRequest, today, now, app }.
- entries are what everyone can see: only the fields in columns, no actions, and an id that is only a place in the list. own are the entries of the member who is signed in, with the fields and actions of own_entries.
- names has the text of a linked record. A member never shows.
- app.run(entry, "action_id", answers?) works on an entry of own. app.request(answers?) sends the request of the page, when canRequest is true. The site asks for the answers that are missing. app.goTo opens ${SITE_VIEW_PAGES.join(', ')}. Offer sign_in when signedIn is false and the page has something for members. No other call works there.
- Everyone can read the code of this view. Never put a name, a price that is not public, or a note for staff in it.
- Visitors use a phone. Design for 390 pixels first. Schedule shows as a list by column, and Board has a menu and no drag. Use a different view for staff.

The component gets { entries, records, today, now, app }, and record in a section.
- entries: the entries of object_type. records[as]: those of each item in reads. An entry has id, name, values by field id, names of linked records by field id, and actions: the ids of the actions it offers now. An empty value is undefined.
- today is "2026-01-31" and now is "14:05", in the time zone of the business. Dates and times are strings, so compare them with < and >.
- app changes things. Call it only from a click or a drop. Each call returns a promise of true when it worked. The portal shows the message, asks for what is missing, and loads the records again. Never keep your own copy of the records.
  app.run(entry, "action_id", answers?) runs an action. When a question is open, or the action makes a sale, the portal opens its own dialog.
  app.add("entries", values?) adds an entry. Name the source: "entries" or the as of a read. Without all required values, a dialog opens.
  app.change(entry, { field_id: value }) changes fields of an entry of your own objects. null empties a field.
  app.together([{ change: entry, values: { bed: "A" } }, { run: other, action: "free", answers: {} }, { add: "entries", values: {} }]) makes up to 50 changes in one step. All are saved, or none. Use it to swap two things, to move a group, or to change every card that people picked. Each change sees the ones before it, so to swap a value that must be unique, empty it on one first. It asks nothing, so send every required value. An action with a sale or with code cannot be in it.
  app.open(entry) opens the record or the entry.
  app.checkIn(booking) marks an entry of $bookings as here.
  app.goTo(page) opens ${VIEW_PAGES.join(', ')}.

Import from "flowfokus" only. No other import, no window, document, fetch, or useEffect. Hooks: ${VIEW_HOOKS.join(', ')}.
tone is neutral, good, warning, critical, or info. gap is 1 to 8.
<Stack gap> <Row gap align justify wrap> <Grid min={240} gap> or <Grid columns={3}>
<Card title action tone onClick label> <Title size="lg|xl"> <Text size="sm|base|lg|xl" muted strong tone> <Badge tone> <Avatar name size> <Icon name size>
Icons: ${VIEW_ICONS.join(', ')}.
<Stat label value hint tone> <Progress label value max tone> <Ring label value max tone size> <Bars label items={[{ label, value, text? }]}> <Empty title action>
<Button variant="primary|secondary|ghost|danger" icon label disabled onClick>
<Tabs label items={[{ value, label }]} value onChange> <Select label options={[{ value, label }]} value placeholder onChange> <Input label value type="text|search|number|date" placeholder hideLabel onChange> <Checkbox label checked onChange> <Stepper label value min max onChange>. onChange gets the value, not an event.
<DayPicker label value today days={7} marks={{ "2026-01-31": 4 }} onChange>: a strip of days with counts.
<Dialog open title onClose footer> <Menu label items={[{ label, onClick }]}>the button text</Menu>
<Board label columns={[{ id, title, tone? }]} cards={[{ id, column, title, text?, tone?, badge?, moves? }]} onMove={(cardId, columnId) => ...} onOpen={(cardId) => ...}>: cards that people drag, or move with a menu. moves lists the ids of the columns that a card can go to now. Leave it out for all of them.
<Schedule label from="09:00" to="18:00" now={now} columns={[{ id, title }]} items={[{ id, column, start, end, title, text?, tone? }]} onOpen={(id)} onSlot={(columnId, time)} onMove={(id, columnId, time)}>: a day by room or person. onSlot is a click on empty time.
<Style css={css}>: your own CSS for your own class names.

You can also use plain elements, such as div, button, input, ul, table, and svg, with className and style. No img, a link, form, id, or ref. Any on... handler works, such as onClick, onKeyDown, onPointerDown, or draggable with onDragStart and onDrop. The event has target.value, key, clientX, clientY, offsetX and offsetY in the element, and box with its width and height. The code runs outside the page, so preventDefault does nothing. Use them for what is special here, such as a floor plan, a ring, a mat, or a course. Take colors from the portal, so light and dark both work: --color-page, --color-surface, --color-raised, --color-well, --color-line, --color-ink, --color-ink-2, --color-ink-3, --color-brand, --color-brand-wash, --color-on-ink, --color-good, --color-warning, --color-critical, --color-info, each of the last four also with -wash and -line, and --color-series-1 to 5. Never write a color yourself.

What makes a view good:
- The one thing people do most is one click away. Put it on the card itself, not in a menu.
- Show time and amount as shapes: a ring for full classes, a bar for a day, a dot for a state.
- Every state looks right: no entries, one, and 200. A list of people has a search. Use Empty with an action.
- It works on a phone: use Grid min and wrap. Buttons have words, or a label.
- No sentences that explain the screen.

Example, for an object locker with the fields number, status, and member, and the action rent:
${EXAMPLE}`
