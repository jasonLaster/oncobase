import * as Popover from "@radix-ui/react-popover";
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { DayPicker } from "react-day-picker";

interface Dates { range: string; from: string; through: string }
type Boundary = "from" | "through";
type Preset = [string, string];
const parse = (day: string) => day ? new Date(day + "T12:00:00") : undefined;
const iso = (d: Date) => [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
const formatter = new Intl.DateTimeFormat("en-US", {month:"short", day:"numeric", year:"numeric"});
const display = (day: string) => day ? formatter.format(parse(day)) : "Any date";

function summary({ range, from, through }: Dates, presets: Preset[]) {
  if (range !== "custom") return presets.find(([id]) => range === id)?.[1] ?? "All time";
  if (from && through) return formatter.formatRange(parse(from)!, parse(through)!);
  return from ? "From " + display(from) : through ? "Through " + display(through) : "All time";
}

// shadcn/ui Calendar + Popover, adapted to the explorer's CSS and open-ended dates.
// https://ui.shadcn.com/docs/components/radix/date-picker
function RangePicker({ value, presets, change, firstDay }: {
  value: Dates; presets: Preset[]; change: (dates: Dates) => void; firstDay: string;
}) {
  const [open, setOpen] = useState(false);
  const [edge, setEdge] = useState<Boundary>("from");
  const [month, setMonth] = useState(new Date());
  const { from, through, range } = value;
  const custom = range === "custom";
  const start = custom ? parse(from) : undefined;
  const end = custom ? parse(through) : undefined;
  function edit(next: Boundary) {
    setEdge(next);
    setMonth((next === "from" ? start : end) ?? start ?? end ?? new Date());
  }
  function setDate(day: Date) {
    const key = iso(day);
    if (edge === "from") {
      change({ range:"custom", from:key, through:end && through >= key ? through : "" });
      setEdge("through");
    } else {
      change({ range:"custom", from:start && from <= key ? from : "", through:key });
    }
  }
  function clear(boundary: Boundary) {
    const next = { ...value, [boundary]:"" };
    if (!next.from && !next.through) next.range = "";
    change(next);
    setEdge(boundary);
  }
  return <Popover.Root open={open} onOpenChange={next => {
    if (next) edit(start && !end ? "through" : "from");
    setOpen(next);
  }}>
    <Popover.Trigger className="range-trigger" aria-label={"Time range, " + summary(value,presets)}>
      <CalendarDays size={16}/><span>{summary(value,presets)}</span><ChevronDown size={15}/>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content data-slot="popover-content" className="range-panel" aria-label="Time range" align="end"
        sideOffset={6} collisionPadding={10} onEscapeKeyDown={event => event.stopPropagation()}>
        <div className="range-presets">
          {presets.map(([id,label]) => <button key={id} aria-pressed={range === id} onClick={() => {
            change({range:id,from:"",through:""}); setOpen(false);
          }}>{label}</button>)}
        </div>
        <div className="range-fields">
          {(["from","through"] as const).map(key => {
            const label = key === "from" ? "Start" : "End";
            const day = custom ? value[key] : "";
            return <div key={key} className="range-field" data-active={edge === key}>
              <button aria-pressed={edge === key} onClick={() => edit(key)}>
                <small>{label}</small>{display(day)}
              </button>
              {day && <button aria-label={"Clear " + label.toLowerCase()} onClick={() => clear(key)}><X size={14}/></button>}
            </div>;
          })}
        </div>
        <DayPicker showOutsideDays mode="range" month={month} onMonthChange={setMonth}
          startMonth={parse(firstDay)} endMonth={new Date()} captionLayout="dropdown"
          selected={start || end ? {from:start ?? end, to:end ?? start} : undefined}
          onDayClick={setDate} disabled={{after:new Date()}}
          formatters={{formatMonthDropdown: d => d.toLocaleString("en-US",{month:"short"})}}
          components={{Chevron: ({orientation}) => {
            const Icon = orientation === "left" ? ChevronLeft : orientation === "right" ? ChevronRight : ChevronDown;
            return <Icon size={orientation === "down" ? 14 : 17}/>;
          }}}
        />
        <div className="range-actions">
          <button onClick={() => { change({range:"",from:"",through:""}); setEdge("from"); }}>Clear dates</button>
          <Popover.Close><Check size={14}/>Done</Popover.Close>
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

export function mountRange(container: HTMLElement, presets: Preset[], firstDay: string, change: (dates: Dates) => void) {
  const root = createRoot(container);
  return (value: Dates) => root.render(<RangePicker {...{value,presets,firstDay,change}}/>);
}
