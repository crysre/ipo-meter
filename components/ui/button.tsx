import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";
import type { ComponentProps } from "react";

const buttonVariants = cva(
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold motion-safe:transition-colors disabled:cursor-wait disabled:opacity-60",
  {
    variants: {
      variant: {
        default: "bg-blue-700 text-white hover:bg-blue-800",
        outline: "bg-panel border border-line text-ink hover:bg-paper",
        tab: "text-muted hover:text-ink aria-pressed:bg-panel aria-pressed:text-brand aria-pressed:shadow-sm",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

type Props = ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ variant, asChild, className, ...props }: Props) {
  const Component = asChild ? Slot : "button";
  return <Component data-slot="button" className={cn(buttonVariants({ variant }), className)} {...props} />;
}
