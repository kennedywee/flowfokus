import { Input } from "@/components/ui/input";
import { MultiSelect, Select } from "@/components/ui/select";
import {
  type AppEdit,
  memberActions,
  memberAsks,
  memberFields,
  newSitePage,
  NO_MEMBER_FIELD,
  type RequestEdit,
  siteFields,
  type SitePageEdit,
} from "./facts";
import { chooseSets, filterOptions, shownSets } from "./logic";
import { Part } from "./LogicEditor";
import { AddButton, EditorCard } from "./ObjectsEditor";
import { Columns, fieldOptions, objectOptions } from "./PagesEditor";

const MAX_PAGES = 5;
const MAX_COLUMNS = 6;
const MAX_ACTIONS = 10;

export function SitePagesEditor({
  edit,
  problems,
  onChange,
}: {
  edit: AppEdit;
  problems: Record<string, string>;
  onChange: (pages: SitePageEdit[]) => void;
}) {
  const { objects, sitePages } = edit;
  const put = (key: string, next: Partial<SitePageEdit>) => onChange(sitePages.map((page) => (page.key === key ? { ...page, ...next } : page)));
  return (
    <>
      {sitePages.map((page, index) => {
        const name = `public page ${index + 1}`;
        const object = objects.find(({ type }) => type === page.objectType);
        const columns = fieldOptions({ fields: siteFields(object) });
        const owners = memberFields(object).map(({ key, label }) => ({ value: key, label: `Their own, by ${label.trim() || "unnamed field"}` }));
        const allowed = memberActions(edit, page.objectType);
        const offered = (object?.actions ?? []).filter((action) => allowed.includes(action) || page.memberActions.includes(action.key));
        return (
          <EditorCard
            key={page.key}
            id={`site-page-${page.key}`}
            noun="Public page"
            number={index + 1}
            name={page.title}
            problem={problems[page.key]}
            onName={(title) => put(page.key, { title })}
            onRemove={() => onChange(sitePages.filter(({ key }) => key !== page.key))}
          >
            <div className="app-use" role="group" aria-label="Everyone sees">
              <p className="app-use__title app-card__title">Everyone sees</p>
              <Select
                className="settings-select"
                aria-label={`Object of ${name}`}
                value={page.objectType}
                options={objectOptions(objects)}
                placeholder="Object"
                searchable={false}
                onValueChange={(value) => {
                  const next = newSitePage(objects.find(({ type }) => type === value));
                  put(page.key, { ...next, key: page.key, slug: page.slug, title: page.title });
                }}
              />
              <Select
                className="settings-select"
                aria-label={`Entries in ${name}`}
                value={page.filter}
                options={filterOptions(object)}
                placeholder="Entries"
                onValueChange={(filter) => put(page.key, { filter })}
              />
              <Columns name={name} options={columns} max={MAX_COLUMNS} values={page.columns} onChange={(next) => put(page.key, { columns: next })} />
            </div>
            {owners.length || page.memberField !== NO_MEMBER_FIELD ? (
              <div className="app-use" role="group" aria-label="Members also see">
                <p className="app-use__title app-card__title">Members also see</p>
                <Select
                  className="settings-select"
                  aria-label={`Member entries in ${name}`}
                  value={page.memberField}
                  options={[{ value: NO_MEMBER_FIELD, label: "Nothing more" }, ...owners]}
                  placeholder="Member field"
                  searchable={false}
                  onValueChange={(memberField) =>
                    put(page.key, { memberField, ...(page.memberColumns.length ? {} : { memberColumns: page.columns }) })
                  }
                />
                {page.memberField === NO_MEMBER_FIELD ? null : (
                  <Columns
                    name={name}
                    label="Member columns"
                    options={columns}
                    max={MAX_COLUMNS}
                    values={page.memberColumns}
                    onChange={(memberColumns) => put(page.key, { memberColumns })}
                  />
                )}
                {page.memberField === NO_MEMBER_FIELD || offered.length === 0 ? null : (
                  <MultiSelect
                    className="settings-select"
                    aria-label={`Actions for members on ${name}`}
                    values={page.memberActions}
                    options={offered.map(({ key, label }) => ({ value: key, label: label.trim() || "Unnamed action" }))}
                    placeholder="No actions"
                    onValuesChange={(next) => put(page.key, { memberActions: next.slice(0, MAX_ACTIONS) })}
                  />
                )}
              </div>
            ) : null}
            {page.memberField === NO_MEMBER_FIELD ? null : (
              <RequestFields edit={edit} page={page} name={name} onChange={(next) => put(page.key, { request: { ...page.request, ...next } })} />
            )}
          </EditorCard>
        );
      })}
      <AddButton disabled={sitePages.length >= MAX_PAGES} onClick={() => onChange([...sitePages, newSitePage(objects[0])])}>
        Add public page
      </AddButton>
    </>
  );
}

function RequestFields({
  edit,
  page: { objectType, memberField, request },
  name,
  onChange,
}: {
  edit: AppEdit;
  page: SitePageEdit;
  name: string;
  onChange: (next: Partial<RequestEdit>) => void;
}) {
  const object = edit.objects.find(({ type }) => type === objectType);
  const fields = object?.fields ?? [];
  const open = new Set(memberAsks(edit, objectType).map(({ key }) => key));
  const asked = fields.filter(({ key }) => open.has(key) || request.asks.includes(key));
  const set = fields.filter(({ key }) => key !== memberField);
  return (
    <div className="app-use" role="group" aria-label="Members can send">
      <p className="app-use__title app-card__title">Members can send</p>
      <Part label="Button">
        <Input
          className="settings-input"
          aria-label={`Request button on ${name}`}
          value={request.label}
          maxLength={40}
          placeholder="No button"
          onChange={(event) => onChange({ label: event.target.value })}
        />
      </Part>
      {request.label.trim() ? (
        <>
          <Part label="Asks for">
            <MultiSelect
              className="settings-select"
              aria-label={`Fields the request on ${name} asks for`}
              values={request.asks}
              options={fieldOptions({ fields: asked })}
              placeholder="Nothing"
              onValuesChange={(asks) => onChange({ asks })}
            />
          </Part>
          <Part label="Sets">
            <MultiSelect
              className="settings-select"
              aria-label={`Values the request on ${name} sets`}
              values={request.sets}
              options={shownSets({ fields: set }, request.sets)}
              placeholder="Nothing"
              onValuesChange={(sets) => onChange({ sets: chooseSets(request.sets, sets) })}
            />
          </Part>
        </>
      ) : null}
    </div>
  );
}
