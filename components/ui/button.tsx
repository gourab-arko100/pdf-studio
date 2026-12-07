import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva("button", {
  variants: { variant: { default: "", primary: "primary" } },
  defaultVariants: { variant: "default" },
});

type ButtonProps = React.ComponentProps<"button"> & VariantProps<typeof buttonVariants>;

export function Button({ className, type = "button", variant, ...props }: ButtonProps) {
  return <button type={type} data-slot="button" className={cn(buttonVariants({ variant }), className)} {...props} />;
}
