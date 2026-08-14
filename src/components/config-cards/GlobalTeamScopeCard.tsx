import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { TeamSelector } from '@/components/TeamSelector';

interface Team {
  id: string;
  name: string;
}

interface TeamScopePayload {
  mode: 'all' | 'selected';
  included_ids: string[];
}

interface CurrentScope {
  mode?: 'all' | 'selected';
  included_ids?: string[];
}

interface GlobalTeamScopeCardProps {
  compact?: boolean;
  showSaveButton?: boolean;
  teams?: Team[];
  currentScope?: CurrentScope;
  onChange?: () => void;
  onScopeChange?: (scope: TeamScopePayload) => void;
}

export const GlobalTeamScopeCard = ({
  compact = false,
  showSaveButton = true,
  teams = [],
  currentScope,
  onChange,
  onScopeChange,
}: GlobalTeamScopeCardProps) => {
  const [hasChanges, setHasChanges] = useState(false);
  const [initialized, setInitialized] = useState(false);

  // Initialize from currentScope or default to 'all'
  const getInitialTeamIds = (): string[] => {
    if (currentScope?.mode === 'selected' && currentScope.included_ids?.length) {
      return currentScope.included_ids;
    }
    return ['all'];
  };

  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>(getInitialTeamIds);

  const buildScopePayload = useCallback((teamIds: string[]): TeamScopePayload => {
    const isAllTeams = teamIds.includes('all') || teamIds.length === 0;
    return {
      mode: isAllTeams ? 'all' : 'selected',
      included_ids: isAllTeams ? [] : teamIds,
    };
  }, []);

  const handleTeamChange = (newSelectedIds: string[]) => {
    setSelectedTeamIds(newSelectedIds);
    setHasChanges(true);
    onChange?.();

    // Report scope to parent
    const scopePayload = buildScopePayload(newSelectedIds);
    onScopeChange?.(scopePayload);
  };

  // Initialize scope on mount - only once
  useEffect(() => {
    if (initialized) return;

    // Initialize from currentScope if provided
    const initialIds = getInitialTeamIds();
    setSelectedTeamIds(initialIds);

    const scopePayload = buildScopePayload(initialIds);
    onScopeChange?.(scopePayload);

    setInitialized(true);
  }, [currentScope, initialized]);

  const handleSave = () => {
    setHasChanges(false);
  };

  const content = (
    <div className="space-y-6">
      <div className="space-y-3">
        <Label className="text-sm font-medium">Team Scope</Label>
        <TeamSelector teams={teams} selectedTeamIds={selectedTeamIds} onChange={handleTeamChange} />
      </div>

      {showSaveButton && (
        <div className="flex justify-end pt-2">
          <Button onClick={handleSave} disabled={!hasChanges}>
            Save Changes
          </Button>
        </div>
      )}
    </div>
  );

  if (compact) {
    return content;
  }

  return (
    <Card className="bg-white rounded-xl border-gray-200 shadow-sm">
      <CardHeader>
        <CardTitle className="text-lg font-semibold">Global Team Scope</CardTitle>
      </CardHeader>
      <CardContent>{content}</CardContent>
    </Card>
  );
};
