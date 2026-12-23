import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { addStarterCode, codeUses, MAX_CODE } from "./code";
import { type AppEdit, appManifest } from "./facts";

export function CodeEditor({ edit, problem, onChange }: { edit: AppEdit; problem: string | undefined; onChange: (next: Partial<AppEdit>) => void }) {
  const uses = codeUses(appManifest(edit));
  return (
    <>
      <Textarea
        className="settings-input app-code"
        aria-label="Code"
        rows={20}
        maxLength={MAX_CODE}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        value={edit.code}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? "app-code-error" : undefined}
        onChange={(event) => onChange({ code: event.target.value })}
      />
      <FieldError id="app-code-error">{problem}</FieldError>
      {uses.length > 0 && !edit.code.trim() ? (
        <div>
          <Button type="button" variant="secondary" size="compact" onClick={() => onChange(addStarterCode(edit))}>
            Add starter code
          </Button>
        </div>
      ) : null}
    </>
  );
}
