import type { ReactNode, Ref } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

export function SettingsPage({
  title,
  action,
  back,
  containerRef,
  children,
}: {
  title: string;
  action?: ReactNode;
  back?: { label: string; onClick: () => void };
  containerRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div className="settings-page" ref={containerRef}>
      {back ? (
        <Button type="button" variant="ghost" size="compact" className="settings-page__back" onClick={back.onClick}>
          <Icon name="chevronLeft" aria-hidden="true" focusable="false" />
          {back.label}
        </Button>
      ) : null}
      <header className="settings-page__head">
        <h2 className="settings-page__title">{title}</h2>
        {action}
      </header>
      {children}
    </div>
  );
}

export function SettingsPageAction({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Button type="button" variant="secondary" size="compact" className="settings-page__action" onClick={onClick}>
      <Icon name="plus" aria-hidden="true" focusable="false" />
      {children}
    </Button>
  );
}

export function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  const id = `settings-section-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <section className="settings-section" aria-labelledby={id}>
      <h3 className="settings-section__title" id={id}>
        {title}
      </h3>
      <div className="settings-section__rows">{children}</div>
    </section>
  );
}

export function SettingsRow({
  title,
  description,
  htmlFor,
  id,
  tag,
  children,
}: {
  title: string;
  description?: string;
  tag?: string;
  htmlFor?: string;
  id?: string;
  children: ReactNode;
}) {
  const descriptionId = htmlFor ? `${htmlFor}-description` : undefined;
  return (
    <div className="settings-row">
      <div className="settings-row__text">
        <span className="settings-row__heading">
          {htmlFor ? (
            <label className="settings-row__title" htmlFor={htmlFor} id={id}>
              {title}
            </label>
          ) : (
            <span className="settings-row__title" id={id}>
              {title}
            </span>
          )}
          {tag ? (
            <Badge variant="tag" className="settings-row__tag">
              {tag}
            </Badge>
          ) : null}
        </span>
        {description ? (
          <span className="settings-row__description" id={descriptionId}>
            {description}
          </span>
        ) : null}
      </div>
      <div className="settings-row__control">{children}</div>
    </div>
  );
}

export function LockLine({ children }: { children: ReactNode }) {
  return (
    <p className="settings-lock">
      <Icon name="roles" aria-hidden="true" focusable="false" />
      {children}
    </p>
  );
}
