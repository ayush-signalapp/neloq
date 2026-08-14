import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface PageLoadingProps {
  text?: string;
  fullScreen?: boolean;
  className?: string;
}

export function PageLoading({ text, fullScreen = false, className }: PageLoadingProps) {
  return (
    <div className={cn(
      "flex flex-col items-center justify-center gap-3",
      fullScreen ? "min-h-screen bg-slate-50" : "h-48",
      className
    )}>
      <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      {text && <p className="text-sm text-muted-foreground">{text}</p>}
    </div>
  );
}
