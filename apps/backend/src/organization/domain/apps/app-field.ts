import { Schema } from 'effect'
import { add, type Fields, findRepeats, key, list, type Problems, text } from './parts.ts'

export const AppField = Schema.Struct({
  id: key,
  label: text(200),
  kind: Schema.Literals(['text', 'long_text', 'number', 'date', 'choice', 'choices', 'checkbox', 'reference']),
  required: Schema.Boolean,
  options: list(text(100), 0, 30),
  reference_target: Schema.optionalKey(Schema.Literals(['member', 'program', 'price', 'sale'])),
})

export function checkFields(fields: Fields, path: string, problems: Problems): void {
  for (const index of findRepeats(fields.map(({ id }) => id))) add(problems, `${path}.${index}.id`, 'is used twice')
  for (const [f, field] of fields.entries()) {
    const offers = field.kind === 'choice' || field.kind === 'choices'
    if (offers !== field.options.length > 0) {
      add(problems, `${path}.${f}.options`, offers ? 'needs options' : 'only fits a choice field')
    }
    if (findRepeats(field.options).length > 0) add(problems, `${path}.${f}.options`, 'has the same option twice')
    if ((field.kind === 'reference') !== (field.reference_target !== undefined)) {
      const message = field.kind === 'reference' ? 'needs a target' : 'only fits a reference field'
      add(problems, `${path}.${f}.reference_target`, message)
    }
  }
}
