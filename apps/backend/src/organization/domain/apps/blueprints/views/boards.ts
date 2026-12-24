export const GRADING_BOARD = `import { Board, Button, Empty, Row, Stack } from "flowfokus"

const COLUMNS = [{ id: "Planned", title: "Planned" }, { id: "Passed", title: "Passed", tone: "good" }, { id: "Not passed", title: "Not passed", tone: "warning" }]
const MOVES = { Passed: "pass", "Not passed": "not_pass" }
const movesOf = (actions) => Object.keys(MOVES).filter((column) => actions.includes(MOVES[column]))

export default function GradingBoard({ entries, app }) {
  const add = <Button icon="add" variant="primary" onClick={() => app.add("entries", { result: "Planned" })}>Plan a grading</Button>
  const cards = entries.map(({ id, name, names, values, actions }) => ({
    id,
    column: values.result,
    moves: movesOf(actions),
    title: names.member ?? name,
    text: [name, values.graded_on].filter(Boolean).join(" · "),
    badge: values.new_belt,
  }))
  const find = (id) => entries.find((entry) => entry.id === id)
  if (entries.length === 0) return <Empty title="No gradings yet" action={add} />
  return (
    <Stack gap={4}>
      <Row justify="end">{add}</Row>
      <Board label="Gradings" columns={COLUMNS} cards={cards} onOpen={(id) => app.open(find(id))} onMove={(id, column) => app.run(find(id), MOVES[column])} />
    </Stack>
  )
}
`

export const EQUIPMENT_BOARD = `import { Board, Button, Empty, Input, Row, Stack, useState } from "flowfokus"

const COLUMNS = [{ id: "Good", title: "Good", tone: "good" }, { id: "Needs repair", title: "Needs repair", tone: "warning" }, { id: "Out of use", title: "Out of use", tone: "critical" }]

export default function EquipmentBoard({ entries, app }) {
  const [search, setSearch] = useState("")
  const add = <Button icon="add" variant="primary" onClick={() => app.add("entries", { condition: "Good" })}>Add equipment</Button>
  const cards = entries
    .filter(({ name }) => name.toLowerCase().includes(search.trim().toLowerCase()))
    .map(({ id, name, names, values }) => ({
      id,
      column: values.condition,
      title: name,
      text: [names.program, values.last_checked ? "Checked " + values.last_checked : "Never checked"].filter(Boolean).join(" · "),
    }))
  const find = (id) => entries.find((entry) => entry.id === id)
  if (entries.length === 0) return <Empty title="No equipment yet" action={add} />
  return (
    <Stack gap={4}>
      <Row justify="between">
        <Input label="Search" hideLabel type="search" placeholder="Search equipment" value={search} onChange={setSearch} />
        {add}
      </Row>
      <Board label="Equipment by condition" columns={COLUMNS} cards={cards} onOpen={(id) => app.open(find(id))} onMove={(id, condition) => app.change(find(id), { condition })} />
    </Stack>
  )
}
`
