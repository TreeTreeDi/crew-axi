import { type KeyboardEvent, type ReactNode } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { cn } from "@/lib/utils";

export interface SegmentOption<T extends string = string> {
  value: T;
  label: ReactNode;
  title?: string;
}

export interface SegmentedControlProps<T extends string = string> {
  options: SegmentOption<T>[];
  value?: T;
  defaultValue?: T;
  onValueChange?: (value: T) => void;
  label: string;
  className?: string;
}

export function SegmentedControl<T extends string = string>({
  options,
  value,
  defaultValue,
  onValueChange,
  label,
  className,
}: SegmentedControlProps<T>) {
  const cur = (value ?? defaultValue ?? options[0]?.value) as T;

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = options.findIndex((o) => o.value === cur);
    const map: Record<string, number> = {
      ArrowRight: i + 1,
      ArrowLeft: i - 1,
      Home: 0,
      End: options.length - 1,
    };
    const to = map[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const o = options[(to + options.length) % options.length];
    onValueChange?.(o.value);
  };

  return (
    <Tabs.Root
      value={cur}
      onValueChange={(next) => onValueChange?.(next as T)}
      className={cn("inline-flex", className)}
    >
      <Tabs.List aria-label={label} className="seg-track" activateOnFocus onKeyDown={onKey}>
        <Tabs.Indicator className="seg-thumb" />
        {options.map((o) => (
          <Tabs.Tab key={o.value} value={o.value} className="seg-tab" title={o.title} aria-label={o.title}>
            {o.label}
          </Tabs.Tab>
        ))}
      </Tabs.List>
    </Tabs.Root>
  );
}
