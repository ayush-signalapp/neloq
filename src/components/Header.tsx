import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NeloqLogo } from '@/components/NeloqLogo';
export function Header() {
  return (
    <header className="sticky top-0 z-50 w-full border-b bg-gradient-to-b from-background to-muted/30 shadow-sm backdrop-blur-sm">
      <div className="flex h-16 items-center justify-between px-6">
        <NeloqLogo size="lg" variant="dark" />

        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 rounded-lg hover:bg-muted transition-colors"
          >
            <Bell className="h-5 w-5 text-muted-foreground" />
          </Button>
        </div>
      </div>
    </header>
  );
}
