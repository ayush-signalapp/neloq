import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface LoadingSpinnerProps {
  size?: "sm" | "lg";
  text?: string;
  className?: string;
}

export function LoadingSpinner({ size = "sm", text, className }: LoadingSpinnerProps) {
  const sizeClass = size === "lg" ? "h-8 w-8" : "h-4 w-4";
  return (
    <div className={cn("flex items-center gap-2 text-muted-foreground", className)}>
      <Loader2 className={cn(sizeClass, "animate-spin")} />
      {text && <span className="text-sm">{text}</span>}
    </div>
  );
}
