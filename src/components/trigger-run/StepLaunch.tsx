/**
 * Step 4: Review & Launch
 *
 * Final review of cohort, rule sets, and run configuration before launching.
 */

import { useEffect, useState } from 'react';
import { Pencil, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ResurrectionAgentType, CohortSelection, SelectedRuleSet } from './types';
import { formatCurrencyWithZero } from '@/lib/currency';
import { apiGet } from '@/lib/api';
import { useWorkspace } from '@/contexts/WorkspaceContext';

interface StepLaunchProps {
  agentType: ResurrectionAgentType;
  cohort: CohortSelection;
  selectedRuleSets: SelectedRuleSet[];
  runName: string;
  onRunNameChange: (name: string) => void;
  onBack: () => void;
  onLaunch: () => void;
  isLaunching: boolean;
  onEditCohort: () => void;
  onEditRules: () => void;
}

export const StepLaunch = ({
  agentType,
  cohort,
  selectedRuleSets,
  runName,
  onRunNameChange,
  onBack,
  onLaunch,
  isLaunching,
  onEditCohort,
  onEditRules,
}: StepLaunchProps) => {
  const { currency } = useWorkspace();
  const isPhoenix = agentType === 'phoenix';
  const agentName = isPhoenix ? 'Phoenix' : 'Ember';

  const [userEmail, setUserEmail] = useState<string>('');
  const [emailError, setEmailError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const fetchProfile = async () => {
      try {
        const data = await apiGet<{ user: { email: string } }>('/api/settings/profile');
        if (!active) return;
        setUserEmail(data?.user?.email || '');
      } catch (error) {
        if (!active) return;
        setEmailError('Failed to load email');
      }
    };

    fetchProfile();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <h2 className="text-xl font-semibold text-slate-900 text-center">Review Your Run</h2>

      {/* Cohort Summary */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="text-xs font-medium text-slate-500 uppercase tracking-wide mb-1">
                Cohort
              </h3>
              <p className="font-semibold text-slate-900">
                {cohort.segment} • {cohort.period}
              </p>
              <p className="text-sm text-slate-600">
                {cohort.count} {isPhoenix ? 'deals' : 'leads'}
                {isPhoenix &&
                  ` • ${formatCurrencyWithZero(cohort.totalValue, currency)} total value`}
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50"
              onClick={onEditCohort}
            >
              <Pencil className="w-3 h-3 mr-1" />
              Edit
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Rule Sets Summary */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="text-xs font-medium text-slate-500 uppercase tracking-wide mb-1">
                Rule Sets
              </h3>
              <ul className="space-y-1">
                {selectedRuleSets.map((rule) => (
                  <li key={rule.id} className="text-sm text-slate-700">
                    • {rule.name}
                  </li>
                ))}
              </ul>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50"
              onClick={onEditRules}
            >
              <Pencil className="w-3 h-3 mr-1" />
              Edit
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Notification Info */}
      <Card className="bg-slate-50">
        <CardContent className="p-4">
          <div className="flex items-start gap-3">
            <Mail className="w-5 h-5 text-slate-400 mt-0.5" />
            <div>
              <p className="text-sm text-slate-700">
                {emailError
                  ? 'We will email you when the analysis is complete.'
                  : `We'll email you at ${userEmail || 'your email'} when the analysis is complete.`}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Run Name */}
      <div>
        <Label htmlFor="runName" className="text-sm font-medium text-slate-700">
          Run Name (optional)
        </Label>
        <Input
          id="runName"
          value={runName}
          onChange={(e) => onRunNameChange(e.target.value)}
          placeholder={`${cohort.segment} - ${cohort.period}`}
          className="mt-1"
        />
      </div>

      {/* Action Buttons */}
      <div className="flex justify-between pt-4">
        <Button variant="outline" onClick={onBack} disabled={isLaunching}>
          Back
        </Button>
        <Button onClick={onLaunch} disabled={isLaunching}>
          {isLaunching ? (
            <>
              <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" />
              Starting...
            </>
          ) : (
            `Start ${agentName} Run`
          )}
        </Button>
      </div>
    </div>
  );
};
