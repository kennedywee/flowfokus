import { useCallback, useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { failureMessage } from "../../lib/format";
import { useLoaded } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { listOpenTimes } from "../../lib/staff.functions";
import { clockTime, timesByHost } from "./facts";

export interface AppointmentStart {
  programs: Schemas["ProgramListItem"][];
  programId: string;
  day: string;
  hostId?: string;
}

export interface PickedTime {
  openTime: Schemas["OpenTimeInput"];
  capacity: number;
  at: { programId: string; day: string };
}

export function AppointmentPicker({
  start,
  time,
  disabled,
  onPick,
}: {
  start: AppointmentStart;
  time: PickedTime | null;
  disabled: boolean;
  onPick: (time: PickedTime | null) => void;
}) {
  const [programId, setProgramId] = useState(start.programId);
  const [day, setDay] = useState(start.day);
  const program = start.programs.find((item) => item.id === programId);
  return (
    <>
      <div className="book-dialog__pair">
        <div className="book-dialog__group">
          <label className="book-dialog__label" htmlFor="appointment-program">
            Appointment
          </label>
          <Select
            id="appointment-program"
            className="sale-input"
            value={programId}
            disabled={disabled}
            options={start.programs.map((item) => ({ value: item.id, label: `${item.name} · ${item.duration_minutes} min` }))}
            onValueChange={(next) => {
              setProgramId(next);
              onPick(null);
            }}
          />
        </div>
        <div className="book-dialog__group">
          <label className="book-dialog__label" htmlFor="appointment-day">
            Day
          </label>
          <Input
            id="appointment-day"
            type="date"
            className="sale-input"
            required
            value={day}
            disabled={disabled}
            onChange={(event) => {
              setDay(event.target.value);
              onPick(null);
            }}
          />
        </div>
      </div>
      {program && day ? (
        <OpenTimes
          key={`${program.id} ${day}`}
          programId={program.id}
          day={day}
          hostId={start.hostId}
          time={time}
          disabled={disabled}
          onPick={(openTime) => onPick({ openTime, capacity: program.capacity, at: { programId: program.id, day } })}
        />
      ) : null}
    </>
  );
}

function OpenTimes({
  programId,
  day,
  hostId,
  time,
  disabled,
  onPick,
}: {
  programId: string;
  day: string;
  hostId?: string;
  time: PickedTime | null;
  disabled: boolean;
  onPick: (time: Schemas["OpenTimeInput"]) => void;
}) {
  const { slug, timezone } = useOrganization();
  const load = useCallback(() => listOpenTimes({ data: { slug, programId, from: day, days: 1 } }), [slug, programId, day]);
  const { data: loaded, loaderRef } = useLoaded(load);
  const hosts = loaded?.ok ? timesByHost(loaded.data, hostId) : [];
  return (
    <div className="open-times" ref={loaderRef} aria-busy={loaded === null || undefined}>
      {hosts.map(({ host, times }) => (
        <fieldset key={host.id} className="book-dialog__group">
          <legend className="book-dialog__label">{host.name}</legend>
          <div className="open-times__list">
            {times.map(({ starts_at }) => (
              <label key={starts_at} className="open-time">
                <input
                  type="radio"
                  name="open-time"
                  className="visually-hidden"
                  checked={time?.openTime.host_id === host.id && time.openTime.starts_at === starts_at}
                  disabled={disabled}
                  onChange={() => onPick({ program_id: programId, host_id: host.id, starts_at })}
                />
                {clockTime(starts_at, timezone)}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {loaded === null ? (
        <p className="book-dialog__note" role="status">
          Loading open times…
        </p>
      ) : !loaded.ok ? (
        <p className="book-dialog__note" role="alert">
          Open times did not load. {failureMessage(loaded.error)}
        </p>
      ) : hosts.length ? null : (
        <p className="book-dialog__note" role="status">
          No open times on this day.
        </p>
      )}
    </div>
  );
}
