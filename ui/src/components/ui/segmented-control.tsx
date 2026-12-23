import {
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Tabs } from "@base-ui/react/tabs";
import { useIsoLayoutEffect } from "@/components/designme/lib/hooks";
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
  const auto = useId();
  const cur = (value ?? defaultValue ?? options[0]?.value) as T;
  const ref = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState<CSSProperties>({ transition: "none" });
  const first = useRef(true);

  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const b = el.querySelector<HTMLElement>('[data-active]');
      if (!b) return;
      setKnob({
        left: b.offsetLeft,
        width: b.offsetWidth,
        ...(first.current ? { transition: "none" } : {}),
      });
      if (first.current) {
        requestAnimationFrame(() => {
          first.current = false;
        });
      }
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [cur, options.length]);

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
      <Tabs.List
        ref={ref}
        aria-label={label}
        id={auto}
        className="seg-track"
        onKeyDown={onKey}
      >
        <span className="seg-thumb" style={knob} aria-hidden="true" />
        {options.map((o) => (
          <Tabs.Tab
            key={o.value}
            value={o.value}
            className="seg-tab"
            title={o.title}
            aria-label={o.title}
          >
            {o.label}
          </Tabs.Tab>
        ))}
      </Tabs.List>
    </Tabs.Root>
  );
}
