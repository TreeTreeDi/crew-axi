import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { cn } from "@/lib/utils";

function Switch({
  className,
  size = "default",
  ...props
}: SwitchPrimitive.Root.Props & { size?: "sm" | "default" }) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      data-kubai-trigger=""
      className={cn(
        "peer relative inline-flex shrink-0 items-center rounded-full border-0 bg-[var(--pill-h)] transition-colors duration-160 outline-none focus-visible:shadow-[0_0_0_2px_var(--canvas),0_0_0_4px_var(--ink)] data-checked:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-50 data-[size=default]:h-[18px] data-[size=default]:w-[30px] data-[size=sm]:h-3.5 data-[size=sm]:w-6",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block rounded-full bg-[var(--sheet)] shadow-sm transition-transform duration-160 data-[size=default]:size-3.5 data-[size=sm]:size-3 data-checked:translate-x-3 data-[size=sm]:data-checked:translate-x-2.5"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
