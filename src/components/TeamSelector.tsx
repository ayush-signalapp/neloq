import { useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

interface Team {
  id: string;
  name: string;
}

interface TeamSelectorProps {
  teams?: Team[];
  selectedTeamIds?: string[];
  onChange?: (selectedTeams: string[]) => void;
}

const ALL_TEAMS_ID = 'all';

export const TeamSelector = ({ teams = [], selectedTeamIds, onChange }: TeamSelectorProps) => {
  const [open, setOpen] = useState(false);
  const [selectedTeams, setSelectedTeams] = useState<string[]>(selectedTeamIds || [ALL_TEAMS_ID]);

  // Build display teams: "All Teams" first, then individual teams if available
  const displayTeams: Team[] = [{ id: ALL_TEAMS_ID, name: 'All Teams' }, ...teams];

  const toggleTeam = (teamId: string) => {
    let newSelection: string[];

    if (teamId === ALL_TEAMS_ID) {
      // Selecting "All Teams" clears individual selections
      newSelection = [ALL_TEAMS_ID];
    } else {
      // Selecting individual team
      if (selectedTeams.includes(teamId)) {
        // Deselecting this team
        newSelection = selectedTeams.filter((t) => t !== teamId);
        // If nothing selected, default back to "All Teams"
        if (
          newSelection.length === 0 ||
          (newSelection.length === 1 && newSelection[0] === ALL_TEAMS_ID)
        ) {
          newSelection = [ALL_TEAMS_ID];
        }
      } else {
        // Adding this team - remove "All Teams" if it was selected
        newSelection = [...selectedTeams.filter((t) => t !== ALL_TEAMS_ID), teamId];
      }
    }

    setSelectedTeams(newSelection);
    onChange?.(newSelection);
  };

  const getButtonText = () => {
    if (selectedTeams.includes(ALL_TEAMS_ID) || selectedTeams.length === 0) {
      return 'All Teams';
    }
    if (selectedTeams.length === 1) {
      const team = teams.find((t) => t.id === selectedTeams[0]);
      return team?.name || '1 team selected';
    }
    return `${selectedTeams.length} teams selected`;
  };

  return (
    <div>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className="w-auto min-w-[200px] justify-between"
          >
            {getButtonText()}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[300px] p-0 bg-background" align="start">
          <Command>
            {teams.length > 0 && <CommandInput placeholder="Search teams..." />}
            <CommandEmpty>No team found.</CommandEmpty>
            <CommandGroup>
              {displayTeams.map((team) => (
                <CommandItem
                  key={team.id}
                  value={team.id}
                  onSelect={() => toggleTeam(team.id)}
                  className="cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <div
                      className={cn(
                        'h-4 w-4 border rounded flex items-center justify-center transition-colors',
                        selectedTeams.includes(team.id)
                          ? 'bg-primary border-primary'
                          : 'border-border bg-background'
                      )}
                    >
                      {selectedTeams.includes(team.id) && (
                        <Check className="h-3 w-3 text-primary-foreground" />
                      )}
                    </div>
                    <span>{team.name}</span>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
};
