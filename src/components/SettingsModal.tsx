import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  X,
  User,
  Plug,
  Bell,
  Users,
  CreditCard,
  Trash2,
  Bot,
  AlertTriangle,
  Loader2,
  Mail,
  Settings2,
} from 'lucide-react';
import {
  useSettingsMain,
  useSettingsIntegrations,
  useSettingsTeam,
  useSettingsBilling,
  useUpdateProfile,
  useUpdateWorkspace,
  useUpdateNotifications,
  useInviteTeamMember,
  useRemoveTeamMember,
} from '@/hooks/queries/useSettings';
import type { SettingsData } from '@/hooks/queries/useSettings';
import hubspotLogo from '@/assets/hubspot-logo.svg';
import { FieldMappingModal } from '@/components/settings/FieldMappingModal';
import { useFieldMappingSummary } from '@/hooks/queries/useFieldMapping';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { apiPost } from '@/lib/api';
import { AgentsSettingsPanel } from '@/components/settings/AgentsSettingsPanel';

// Types imported from @/hooks/queries/useSettings

type SettingsTab = 'general' | 'integrations' | 'agents' | 'notifications' | 'team' | 'billing';

interface SettingsModalProps {
  children: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const navigationItems = [
  { id: 'general' as const, label: 'General', icon: User },
  { id: 'integrations' as const, label: 'Integrations', icon: Plug },
  { id: 'agents' as const, label: 'Agents', icon: Bot },
  { id: 'notifications' as const, label: 'Notifications', icon: Bell },
  { id: 'team' as const, label: 'Team', icon: Users },
  { id: 'billing' as const, label: 'Billing', icon: CreditCard },
];

export function SettingsModal({ children, open, onOpenChange }: SettingsModalProps) {
  const [selectedTab, setSelectedTab] = useState<SettingsTab>('general');
  const [disconnectModalOpen, setDisconnectModalOpen] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const navigate = useNavigate();
  const { toast } = useToast();
  const { refreshOnboardingStep } = useAuth();

  // Fetch main settings via React Query (cached, prefetched on app mount)
  const { data: settingsData, isPending: isLoading } = useSettingsMain();

  const handleDisconnect = async () => {
    setIsDisconnecting(true);
    try {
      await apiPost('/api/onboarding/disconnect', {});
      toast({
        title: 'CRM Disconnected',
        description: 'Your CRM has been disconnected successfully.',
      });
      await refreshOnboardingStep();
      setDisconnectModalOpen(false);
      onOpenChange?.(false);
      navigate('/onboarding/connect-crm');
    } catch (error) {
      console.error('Disconnect error:', error);
      toast({
        title: 'Error',
        description: 'Failed to disconnect CRM. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsDisconnecting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent
        className="max-w-5xl h-[85vh] p-0 overflow-hidden flex flex-col bg-white rounded-xl shadow-2xl"
        hideClose
      >
        <div className="flex flex-1 h-full min-h-0 font-sans">
          {/* Left Sidebar */}
          <div className="w-64 border-r bg-white flex-none overflow-y-auto flex flex-col">
            <div className="p-6 border-b border-border flex-none">
              <h2 className="text-lg font-bold text-foreground">Settings</h2>
            </div>
            <nav className="flex-1 overflow-y-auto p-3">
              <div className="space-y-1">
                {navigationItems.map((item) => {
                  const IconComponent = item.icon;
                  const isActive = selectedTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => setSelectedTab(item.id)}
                      className={cn(
                        'w-full flex items-center gap-3 px-4 py-2.5 rounded-md text-sm font-medium transition-colors',
                        isActive
                          ? 'bg-white text-primary shadow-sm'
                          : 'text-muted-foreground hover:bg-gray-100 hover:text-foreground'
                      )}
                    >
                      <IconComponent className="h-4 w-4" />
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </nav>
          </div>

          {/* Right Content Area */}
          <div className="flex-1 flex flex-col h-full min-h-0 bg-gray-50">
            <div className="flex justify-end p-4 border-b border-border flex-none">
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-md"
                onClick={() => onOpenChange?.(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="flex-1 overflow-y-auto p-8">
              {isLoading ? (
                <div className="flex items-center justify-center h-full">
                  <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                </div>
              ) : (
                <>
                  {selectedTab === 'general' && (
                    <GeneralSettings settingsData={settingsData ?? null} />
                  )}
                  {selectedTab === 'integrations' && (
                    <IntegrationsSettings
                      onDisconnectClick={() => setDisconnectModalOpen(true)}
                      canDisconnect={settingsData?.user?.role === 'super_admin'}
                    />
                  )}
                  {selectedTab === 'agents' && <AgentsSettingsPanel />}
                  {selectedTab === 'notifications' && (
                    <NotificationsSettings settingsData={settingsData ?? null} />
                  )}
                  {selectedTab === 'team' && <TeamSettings />}
                  {selectedTab === 'billing' && <BillingSettings />}
                </>
              )}
            </div>
          </div>
        </div>
      </DialogContent>

      {/* Disconnect Confirmation Modal */}
      <AlertDialog open={disconnectModalOpen} onOpenChange={setDisconnectModalOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              Disconnect CRM
            </AlertDialogTitle>
            <AlertDialogDescription className="text-left">
              If you disconnect your CRM, any active sync or agents will stop running. All synced
              data, findings, and agent configurations will be permanently removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDisconnecting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDisconnect}
              disabled={isDisconnecting}
              className="bg-red-600 hover:bg-red-700 focus:ring-red-600"
            >
              {isDisconnecting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Disconnecting...
                </>
              ) : (
                'Disconnect'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}

// ============================================================================
// GENERAL SETTINGS
// ============================================================================

function GeneralSettings({ settingsData }: { settingsData: SettingsData | null }) {
  const [displayName, setDisplayName] = useState(settingsData?.user?.full_name || '');
  const [workspaceName, setWorkspaceName] = useState(settingsData?.workspace?.name || '');
  const { toast } = useToast();
  const updateProfile = useUpdateProfile();
  const updateWorkspace = useUpdateWorkspace();
  const isSaving = updateProfile.isPending || updateWorkspace.isPending;

  const handleSaveProfile = async () => {
    if (!displayName.trim()) return;
    updateProfile.mutate(
      { full_name: displayName.trim() },
      {
        onSuccess: () =>
          toast({ title: 'Profile updated', description: 'Your display name has been saved.' }),
        onError: () =>
          toast({
            title: 'Error',
            description: 'Failed to update profile',
            variant: 'destructive',
          }),
      }
    );
  };

  const handleSaveWorkspace = async () => {
    if (!workspaceName.trim()) return;
    updateWorkspace.mutate(
      { name: workspaceName.trim() },
      {
        onSuccess: () =>
          toast({ title: 'Workspace updated', description: 'Workspace name has been saved.' }),
        onError: () =>
          toast({
            title: 'Error',
            description: 'Failed to update workspace',
            variant: 'destructive',
          }),
      }
    );
  };

  return (
    <div className="space-y-6">
      <Card className="bg-white rounded-xl shadow-sm border border-gray-100">
        <CardHeader>
          <CardTitle className="text-lg font-medium text-gray-900">Profile</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-start gap-6">
            <Avatar className="h-16 w-16">
              <AvatarFallback className="bg-primary text-primary-foreground text-lg">
                {displayName ? (
                  displayName
                    .split(' ')
                    .map((n) => n[0])
                    .join('')
                    .toUpperCase()
                ) : (
                  <User className="h-8 w-8" />
                )}
              </AvatarFallback>
            </Avatar>
            <div className="flex-1 space-y-4">
              <div className="space-y-2">
                <Label htmlFor="displayName">Display Name</Label>
                <div className="flex gap-2">
                  <Input
                    id="displayName"
                    placeholder="Enter your name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                  <Button onClick={handleSaveProfile} disabled={isSaving || !displayName.trim()}>
                    {isSaving ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> Saving...
                      </>
                    ) : (
                      'Save'
                    )}
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={settingsData?.user?.email || ''}
                  disabled
                  className="bg-gray-50"
                />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="bg-white rounded-xl shadow-sm border border-gray-100">
        <CardHeader>
          <CardTitle className="text-lg font-medium text-gray-900">Preferences</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="workspace">Workspace Name</Label>
            <div className="flex gap-2">
              <Input
                id="workspace"
                placeholder="My Workspace"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
              />
              <Button onClick={handleSaveWorkspace} disabled={isSaving || !workspaceName.trim()}>
                {isSaving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Saving...
                  </>
                ) : (
                  'Save'
                )}
              </Button>
            </div>
          </div>
          <div className="space-y-2 opacity-50 pointer-events-none">
            <Label htmlFor="timezone" className="text-muted-foreground">
              Timezone
            </Label>
            <Input
              id="timezone"
              value={settingsData?.workspace?.timezone || 'UTC'}
              disabled
              className="bg-gray-50"
            />
            <p className="text-xs text-gray-400">Determines when your Daily Briefing is sent.</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ============================================================================
// INTEGRATIONS SETTINGS
// ============================================================================

function IntegrationsSettings({
  onDisconnectClick,
  canDisconnect,
}: {
  onDisconnectClick: () => void;
  canDisconnect: boolean;
}) {
  // Fetch integration data via React Query (cached, prefetched on app mount)
  const { data, isPending: isLoading } = useSettingsIntegrations();
  const [fieldMappingEntityType, setFieldMappingEntityType] = useState<'deal' | 'lead' | null>(
    null
  );

  const formatLastSynced = (iso: string | null): string => {
    if (!iso) return 'Not synced yet';

    const diffMs = Date.now() - new Date(iso).getTime();
    if (Number.isNaN(diffMs) || diffMs < 0) return 'Recently synced';

    const minutes = Math.floor(diffMs / 60000);
    if (minutes < 1) return 'Synced just now';
    if (minutes < 60) return `Last synced ${minutes} min${minutes === 1 ? '' : 's'} ago`;

    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `Last synced ${hours} hour${hours === 1 ? '' : 's'} ago`;

    const days = Math.floor(hours / 24);
    return `Last synced ${days} day${days === 1 ? '' : 's'} ago`;
  };

  const _formatDateTime = (iso: string | null): string => {
    if (!iso) return 'N/A';

    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return 'N/A';

    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  };

  const renderProviderIcon = (provider: string) => {
    if (provider.toLowerCase() === 'hubspot') {
      return (
        <img src={hubspotLogo} alt="HubSpot" className="h-12 w-12 rounded-lg object-contain" />
      );
    }

    return (
      <div className="h-12 w-12 rounded-lg bg-slate-100 flex items-center justify-center text-slate-500">
        <Plug className="h-6 w-6" />
      </div>
    );
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-48">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const integration = data?.integration;

  const providerName = integration?.display_name || 'CRM';
  const isDisconnected =
    !integration || integration.status === 'disconnected' || !integration.is_active;

  if (isDisconnected) {
    return (
      <div className="space-y-6">
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4">
                {integration?.provider ? (
                  <div className="opacity-50">{renderProviderIcon(integration.provider)}</div>
                ) : (
                  <div className="opacity-50">{renderProviderIcon('crm')}</div>
                )}
                <div>
                  <p className="text-sm font-medium text-foreground">{providerName}</p>
                  <p className="text-xs text-muted-foreground">No active integration</p>
                </div>
              </div>
              <Badge variant="outline">Disconnected</Badge>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              {renderProviderIcon(integration.provider)}
              <div>
                <CardTitle className="text-base">{integration.display_name}</CardTitle>
                <p className="text-xs text-muted-foreground">
                  Portal ID: {integration.portal_id || 'N/A'}
                </p>
              </div>
            </div>
            <span className="font-mono text-sm text-muted-foreground">
              {formatLastSynced(integration.last_synced_at)}
            </span>
          </div>
        </CardHeader>
        <CardContent className="space-y-1">
          {/* Field mapping rows — same pattern as Agents tab */}
          <FieldMappingRow
            entityType="deal"
            label="Deal Fields"
            onConfigure={() => setFieldMappingEntityType('deal')}
          />
          <FieldMappingRow
            entityType="lead"
            label="Lead Fields"
            onConfigure={() => setFieldMappingEntityType('lead')}
          />

          <div className="flex items-center gap-3 pt-4">
            <Button
              variant="ghost"
              size="sm"
              onClick={onDisconnectClick}
              disabled={!canDisconnect}
              className="text-red-600 hover:text-red-700 hover:bg-red-50"
            >
              Disconnect
            </Button>
            {!canDisconnect && (
              <p className="text-xs text-muted-foreground">Only super admins can disconnect CRM.</p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Field Mapping Modal */}
      <FieldMappingModal
        open={fieldMappingEntityType !== null}
        onOpenChange={(open) => {
          if (!open) setFieldMappingEntityType(null);
        }}
        defaultEntityType={fieldMappingEntityType || 'deal'}
      />
    </div>
  );
}

// ============================================================================
// FIELD MAPPING ROW (used in IntegrationsSettings — matches Agents tab row style)
// ============================================================================

function FieldMappingRow({
  entityType,
  label,
  onConfigure,
}: {
  entityType: 'deal' | 'lead';
  label: string;
  onConfigure: () => void;
}) {
  const summary = useFieldMappingSummary();
  const data = summary[entityType];

  return (
    <div className="flex items-center justify-between py-4 border-b border-border last:border-b-0">
      <div>
        <p className="text-sm font-medium text-foreground">{label}</p>
        <p className="text-xs text-muted-foreground">
          {data.isLoading ? (
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="h-3 w-3 animate-spin" />
              Loading...
            </span>
          ) : (
            <>
              {data.coreMappings} fields mapped
              {data.customImported > 0 && ` · ${data.customImported} custom imported`}
            </>
          )}
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={onConfigure}>
        <Settings2 className="h-4 w-4 mr-1.5" />
        Configure
      </Button>
    </div>
  );
}

// ============================================================================
// NOTIFICATIONS SETTINGS
// ============================================================================

function NotificationsSettings({ settingsData }: { settingsData: SettingsData | null }) {
  const [dailyBriefingEnabled, setDailyBriefingEnabled] = useState(
    settingsData?.notifications?.daily_briefing_enabled ?? true
  );
  const [dailyBriefingTime, setDailyBriefingTime] = useState(
    settingsData?.notifications?.daily_briefing_time || '09:00'
  );
  const [weeklySummaryEnabled, _setWeeklySummaryEnabled] = useState(
    settingsData?.notifications?.weekly_summary_enabled ?? true
  );

  // Parse 24h time string into 12h components for selects
  const parsedHour24 = parseInt(dailyBriefingTime.split(':')[0], 10) || 9;
  const parsedPeriod = parsedHour24 >= 12 ? 'PM' : 'AM';
  const parsedHour12 =
    parsedHour24 === 0 ? 12 : parsedHour24 > 12 ? parsedHour24 - 12 : parsedHour24;

  const updateTime = (hour12: number, period: string) => {
    let hour24 = hour12;
    if (period === 'AM' && hour12 === 12) hour24 = 0;
    else if (period === 'PM' && hour12 !== 12) hour24 = hour12 + 12;
    setDailyBriefingTime(`${String(hour24).padStart(2, '0')}:00`);
  };
  const { toast } = useToast();
  const updateNotifications = useUpdateNotifications();
  const isSaving = updateNotifications.isPending;

  const handleSave = () => {
    updateNotifications.mutate(
      {
        daily_briefing_enabled: dailyBriefingEnabled,
        daily_briefing_time: dailyBriefingTime,
        weekly_summary_enabled: weeklySummaryEnabled,
      },
      {
        onSuccess: () =>
          toast({
            title: 'Notifications updated',
            description: 'Your notification preferences have been saved.',
          }),
        onError: () =>
          toast({
            title: 'Error',
            description: 'Failed to update notifications',
            variant: 'destructive',
          }),
      }
    );
  };

  return (
    <div className="space-y-6">
      <Card className="bg-white rounded-xl shadow-sm border border-gray-100">
        <CardHeader>
          <CardTitle className="text-lg font-medium text-gray-900">Email Digests</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <Label>Daily Morning Briefing</Label>
            <Switch
              checked={dailyBriefingEnabled}
              onCheckedChange={(checked) => setDailyBriefingEnabled(checked)}
            />
          </div>
          <div className="space-y-2">
            <Label>Send at:</Label>
            <div className="flex items-center gap-2">
              <Select
                value={String(parsedHour12)}
                onValueChange={(v) => updateTime(parseInt(v, 10), parsedPeriod)}
              >
                <SelectTrigger className="w-[70px] h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                    <SelectItem key={h} value={String(h)}>
                      {String(h).padStart(2, '0')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={parsedPeriod} onValueChange={(v) => updateTime(parsedHour12, v)}>
                <SelectTrigger className="w-[72px] h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="AM">AM</SelectItem>
                  <SelectItem value="PM">PM</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex items-center justify-between pt-4 border-t opacity-50 pointer-events-none">
            <div>
              <p className="font-medium text-sm text-muted-foreground">Weekly Summary</p>
              <p className="text-xs text-gray-400">Pipeline health digest every Monday</p>
            </div>
            <Switch disabled />
          </div>
          <div className="flex justify-end pt-4">
            <Button onClick={handleSave} disabled={isSaving} size="sm">
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Saving...
                </>
              ) : (
                'Save'
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="bg-white rounded-xl shadow-sm border border-gray-100">
        <CardHeader>
          <CardTitle className="text-lg font-medium text-gray-900">
            Real-Time Slack Alerts
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 opacity-50 pointer-events-none">
          <div className="flex items-center justify-between py-2 border-b">
            <div>
              <p className="font-medium text-sm text-muted-foreground">High Value Deal Risk</p>
              <p className="text-xs text-muted-foreground">
                Alert when deals above threshold value show risk signals
              </p>
            </div>
            <Switch disabled />
          </div>
          <div className="flex items-center justify-between py-2">
            <div>
              <p className="font-medium text-sm text-muted-foreground">Lead Leakage Alert</p>
              <p className="text-xs text-muted-foreground">
                Notify when leads go stale without activity
              </p>
            </div>
            <Switch disabled />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ============================================================================
// TEAM SETTINGS
// ============================================================================

function TeamSettings() {
  const [invitingUserId, setInvitingUserId] = useState<string | null>(null);
  const [removingUserId, setRemovingUserId] = useState<string | null>(null);
  const { toast } = useToast();

  // Fetch team data via React Query (cached, prefetched on app mount)
  const { data: teamData, isPending: isLoading } = useSettingsTeam();
  const inviteMember = useInviteTeamMember();
  const removeMember = useRemoveTeamMember();

  const handleInvite = (userId: string) => {
    setInvitingUserId(userId);
    inviteMember.mutate(
      { user_id: userId },
      {
        onSuccess: (result) => {
          if (result.email_sent === false) {
            toast({
              title: 'Invite created, email failed',
              description:
                result.email_error || 'Invitation was created but email delivery failed.',
              variant: 'destructive',
            });
          } else {
            toast({
              title: 'Invitation sent',
              description: result.message || 'The user will receive an email invitation.',
            });
          }
          setInvitingUserId(null);
        },
        onError: (error: unknown) => {
          toast({
            title: 'Error',
            description: error instanceof Error ? error.message : 'Failed to send invitation',
            variant: 'destructive',
          });
          setInvitingUserId(null);
        },
      }
    );
  };

  const handleRemove = (userId: string) => {
    setRemovingUserId(userId);
    removeMember.mutate(userId, {
      onSuccess: () => {
        toast({
          title: 'Member removed',
          description: 'The user has been removed from the workspace.',
        });
        setRemovingUserId(null);
      },
      onError: (error: unknown) => {
        toast({
          title: 'Error',
          description: error instanceof Error ? error.message : 'Failed to remove member',
          variant: 'destructive',
        });
        setRemovingUserId(null);
      },
    });
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-48">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Members */}
      <Card className="bg-white rounded-xl shadow-sm border border-gray-100">
        <CardHeader>
          <CardTitle className="text-lg font-medium text-gray-900">Members</CardTitle>
        </CardHeader>
        <CardContent>
          {!teamData?.members || teamData.members.length === 0 ? (
            <p className="text-sm text-gray-500">No members yet</p>
          ) : (
            <div className="space-y-3">
              {teamData.members.map((member) => (
                <div
                  key={member.id}
                  className="flex items-center justify-between py-3 border-b last:border-0"
                >
                  <div className="flex items-center gap-3">
                    <Avatar className="h-10 w-10">
                      <AvatarFallback className="bg-primary/10 text-primary text-sm">
                        {member.full_name
                          ?.split(' ')
                          .map((n) => n[0])
                          .join('')
                          .toUpperCase() || member.email[0].toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-medium text-sm">{member.full_name || 'Unknown'}</p>
                        {member.status === 'invited' && (
                          <Badge variant="outline" className="text-xs">
                            Pending
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-gray-500">{member.email}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="capitalize">
                      {member.role === 'super_admin' ? 'Super Admin' : member.role || 'Unknown'}
                    </Badge>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => handleRemove(member.id)}
                      disabled={removingUserId === member.id}
                    >
                      {removingUserId === member.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4 text-red-500" />
                      )}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* CRM Users - Add from CRM */}
      {teamData?.crm_users && teamData.crm_users.length > 0 && (
        <Card className="bg-white rounded-xl shadow-sm border border-gray-100">
          <CardHeader>
            <CardTitle className="text-lg font-medium text-gray-900">
              Add Users from your CRM
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {teamData.crm_users.map((user) => (
                <div
                  key={user.id}
                  className="flex items-center justify-between py-3 border-b last:border-0"
                >
                  <div className="flex items-center gap-3">
                    <Avatar className="h-10 w-10">
                      <AvatarFallback className="bg-gray-100 text-gray-500 text-sm">
                        {user.full_name
                          ?.split(' ')
                          .map((n) => n[0])
                          .join('')
                          .toUpperCase() || user.email[0].toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div>
                      <p className="font-medium text-sm">{user.full_name || 'Unknown'}</p>
                      <p className="text-xs text-gray-500">{user.email}</p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => handleInvite(user.id)}
                    disabled={invitingUserId === user.id}
                  >
                    {invitingUserId === user.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <>
                        <Mail className="h-4 w-4 mr-1" />
                        Invite
                      </>
                    )}
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ============================================================================
// BILLING SETTINGS
// ============================================================================

function BillingSettings() {
  const { data: usageData, isPending } = useSettingsBilling();

  if (isPending) {
    return (
      <div className="flex items-center justify-center h-48">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const formatNumber = (n: number) => n.toLocaleString();

  return (
    <div className="space-y-6">
      <Card className="bg-white rounded-xl shadow-sm border border-gray-100">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-lg font-medium text-gray-900">Plan Usage</CardTitle>
              <Badge className="bg-blue-100 text-blue-700 hover:bg-blue-100 mt-2">Pro Plan</Badge>
            </div>
            {usageData?.current_period && (
              <p className="text-xs text-gray-500">
                {new Date(usageData.current_period.start).toLocaleDateString()} -{' '}
                {new Date(usageData.current_period.end).toLocaleDateString()}
              </p>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Active Agents Meter */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-gray-900">Active Agent Records</span>
              <span className="text-gray-500">
                {formatNumber(usageData?.active_agents?.used || 0)} /{' '}
                {formatNumber(usageData?.active_agents?.limit || 5000)}
              </span>
            </div>
            <Progress value={usageData?.active_agents?.percentage || 0} className="h-2" />
            <p className="text-xs text-gray-500">
              {usageData?.active_agents?.percentage || 0}% of your plan limit (records processed by
              Iris & Atlas)
            </p>
          </div>

          {/* Resurrection Runs Meter */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-gray-900">Resurrection Run Records</span>
              <span className="text-gray-500">
                {formatNumber(usageData?.resurrection?.used || 0)} /{' '}
                {formatNumber(usageData?.resurrection?.limit || 2000)}
              </span>
            </div>
            <Progress value={usageData?.resurrection?.percentage || 0} className="h-2" />
            <p className="text-xs text-gray-500">
              {usageData?.resurrection?.percentage || 0}% of your plan limit (total records
              processed by Phoenix & Ember; reruns count again)
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
