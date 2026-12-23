import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap border border-transparent font-medium outline-none select-none transition-[background-color,color,transform,box-shadow] duration-150 ease-out active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-card text-foreground shadow-[var(--shadow-sheet)] hover:bg-muted",
        primary:
          "bg-primary text-primary-foreground hover:opacity-90",
        outline:
          "border-border bg-transparent hover:bg-muted",
        ghost:
          "bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
        destructive:
          "bg-transparent text-destructive hover:bg-[var(--danger-soft)]",
        link: "text-foreground underline-offset-4 hover:underline",
      },
      size: {
        default: "h-7 rounded-[var(--radius-sm)] px-2.5 text-xs",
        sm: "h-6 rounded-[var(--radius-xs)] px-2 text-[11px]",
        xs: "h-5.5 rounded-[var(--radius-xs)] px-1.5 text-[11px]",
        lg: "h-8 rounded-[var(--radius-sm)] px-3 text-sm",
        icon: "size-7 rounded-[var(--radius-sm)] p-0",
        "icon-sm": "size-6 rounded-[var(--radius-xs)] p-0",
        "icon-xs": "size-[22px] rounded-[var(--radius-xs)] p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      data-kubai-trigger=""
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
