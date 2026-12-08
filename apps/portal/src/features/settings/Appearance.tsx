import { Select } from "@/components/ui/select";
import { THEME_CHOICES, useThemeChoice } from "../../lib/use-theme-choice";
import type { Theme } from "../../lib/validate";
import { SettingsPage, SettingsRow, SettingsSection } from "./SettingsPage";

export function Appearance() {
  const { theme, choose } = useThemeChoice();
  return (
    <SettingsPage title="Appearance">
      <SettingsSection title="Display">
        <SettingsRow title="Theme" htmlFor="settings-theme">
          <Select
            id="settings-theme"
            className="settings-select"
            value={theme}
            options={THEME_CHOICES}
            onValueChange={(choice) => void choose(choice as Theme)}
          />
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
