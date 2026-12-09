"use client";

import { CalendarIcon } from "lucide-react";
import { useState } from "react";
import { zhTW } from "react-day-picker/locale";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { t } from "@/lib/i18n/admin";
import { cn } from "@/lib/utils";

const pad = (n: number) => String(n).padStart(2, "0");
const toDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** "YYYY-MM-DD" (the start of a longer value is enough) → that calendar day in the browser's time zone. */
function parseDay(value: string | undefined): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");
  if (!m) return undefined;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

const timeOf = (value: string) => /T(\d{2}:\d{2})/.exec(value)?.[1] ?? "";

interface DatePickerProps {
  /** "YYYY-MM-DD", with `withTime` "YYYY-MM-DDTHH:mm" (what `<input type="date">` / `datetime-local` use). Empty = no date. */
  value: string;
  onChange: (value: string) => void;
  /** Also asks for a time of day. The popover then stays open after a day is picked. */
  withTime?: boolean;
  /** First / last day that can be picked ("YYYY-MM-DD") */
  min?: string;
  max?: string;
  id?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
}

/**
 * Date field of the management panel: a button that opens the shadcn calendar (Traditional Chinese) in a popover.
 * The value is a plain string in the shape of the native date inputs, so it goes into forms and URLs as it is.
 */
export function DatePicker({ value, onChange, withTime = false, min, max, id, placeholder, disabled, className, ...aria }: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const selected = parseDay(value);
  const time = timeOf(value);
  const minDay = parseDay(min);
  const maxDay = parseDay(max);

  const label = selected ? `${toDay(selected).replaceAll("-", "/")}${withTime && time ? ` ${time}` : ""}` : null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            disabled={disabled}
            data-empty={!label || undefined}
            className={cn("justify-start gap-2 font-normal tabular-nums data-empty:text-muted-foreground", className)}
            {...aria}
          />
        }
      >
        <CalendarIcon className="text-muted-foreground" />
        {label ?? placeholder ?? (withTime ? t.datePicker.placeholderTime : t.datePicker.placeholder)}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto gap-2 p-2" data-testid="date-picker">
        <Calendar
          mode="single"
          locale={zhTW}
          selected={selected}
          defaultMonth={selected ?? maxDay}
          disabled={[...(minDay ? [{ before: minDay }] : []), ...(maxDay ? [{ after: maxDay }] : [])]}
          onSelect={(day) => {
            if (!day) return; // clicking the selected day again keeps it; "clear" is its own button
            if (withTime) onChange(`${toDay(day)}T${time || "00:00"}`);
            else {
              onChange(toDay(day));
              setOpen(false);
            }
          }}
        />
        {withTime ? (
          <label className="flex items-center justify-between gap-3 border-t px-1 pt-2 text-sm">
            <span className="text-muted-foreground">{t.datePicker.time}</span>
            <Input
              type="time"
              value={time}
              disabled={!selected}
              onChange={(e) => selected && e.target.value && onChange(`${toDay(selected)}T${e.target.value}`)}
              className="w-auto tabular-nums"
            />
          </label>
        ) : null}
        {value || withTime ? (
          <div className="flex justify-between gap-2 border-t pt-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!value}
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
            >
              {t.datePicker.clear}
            </Button>
            {withTime ? (
              <Button type="button" size="sm" onClick={() => setOpen(false)}>
                {t.datePicker.done}
              </Button>
            ) : null}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
