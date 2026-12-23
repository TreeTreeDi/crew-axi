import type { ComponentProps } from "react";
import { Input as InputPrimitive } from "@base-ui/react/input";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "h-7 w-full min-w-0 rounded-[var(--radius-sm)] border-0 bg-[var(--sheet-sub)] px-2.5 text-xs text-foreground shadow-[inset_0_0_0_1px_var(--line)] outline-none transition-shadow duration-150 placeholder:text-muted-foreground focus-visible:shadow-[inset_0_0_0_1.5px_var(--ink)] disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
