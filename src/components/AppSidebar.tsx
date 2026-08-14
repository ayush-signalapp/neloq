import { NavLink } from '@/components/NavLink';
import { Inbox, BarChart3, Settings, ChevronUp, LogOut } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SettingsModal } from '@/components/SettingsModal';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useNavigate } from 'react-router-dom';

const menuItems = [
  { title: 'Inbox', icon: Inbox, path: '/home' },
  { title: 'Outcomes', icon: BarChart3, path: '/outcomes' },
];

function getInitials(name: string | undefined, email: string | undefined): string {
  if (name) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return parts[0].substring(0, 2).toUpperCase();
  }
  if (email) return email.substring(0, 2).toUpperCase();
  return '??';
}

export function AppSidebar() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { user, userFullName, signOut } = useAuth();
  const navigate = useNavigate();

  const email = user?.email;
  const displayName = userFullName || email || 'User';
  const firstName = userFullName ? userFullName.trim().split(/\s+/)[0] : email || 'User';
  const initials = getInitials(userFullName || undefined, email);

  const handleLogout = async () => {
    await signOut();
    navigate('/auth/login', { replace: true });
  };

  return (
    <aside className="w-52 border-r bg-background h-[calc(100vh-4rem)] flex flex-col">
      <nav className="flex flex-col gap-1 p-4 pt-6 flex-1">
        {menuItems.map((item) => (
          <NavLink
            key={item.path}
            to={item.path}
            className={cn(
              'flex items-center gap-3 px-4 py-2.5 text-sm text-muted-foreground rounded-lg transition-all duration-150 hover:bg-muted/60'
            )}
            activeClassName="bg-muted/60 text-foreground font-medium border-l-2 border-primary pl-[14px]"
          >
            <item.icon className="h-5 w-5" strokeWidth={1.5} />
            <span>{item.title}</span>
          </NavLink>
        ))}
      </nav>

      <div className="p-4 border-t">
        <SettingsModal open={settingsOpen} onOpenChange={setSettingsOpen}>
          <></>
        </SettingsModal>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className={cn(
                'flex items-center gap-3 p-3 w-full hover:bg-secondary/80 rounded-lg cursor-pointer transition-all duration-150'
              )}
            >
              <Avatar className="h-8 w-8">
                <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
                  {initials}
                </AvatarFallback>
              </Avatar>
              <span className="text-sm font-medium truncate flex-1 text-left">{firstName}</span>
              <ChevronUp className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
            </button>
          </DropdownMenuTrigger>

          <DropdownMenuContent side="right" align="end" className="w-64 shadow-xl rounded-xl">
            {/* User Identity Header */}
            <div className="p-3 bg-muted/20 border-b">
              <div className="flex items-center gap-3">
                <Avatar className="h-10 w-10">
                  <AvatarFallback className="bg-primary/10 text-primary text-sm font-semibold">
                    {initials}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold truncate">{displayName}</p>
                  <p className="text-xs text-muted-foreground truncate">{email}</p>
                </div>
                <button
                  onClick={handleLogout}
                  className="flex items-center justify-center p-2 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-md transition-all duration-150"
                  title="Log Out"
                >
                  <LogOut className="h-4 w-4" strokeWidth={1.5} />
                </button>
              </div>
            </div>

            <DropdownMenuSeparator />

            {/* Navigation Items */}
            <DropdownMenuItem onClick={() => setSettingsOpen(true)} className="cursor-pointer py-3">
              <Settings className="h-4 w-4 mr-2" strokeWidth={1.5} />
              <span>Settings</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </aside>
  );
}
