import { useState } from 'react';
import { MagicInput } from '@/components/MagicInput';

type AgentId =
  | 'active-deal-guardian'
  | 'deal-segments-agent'
  | 'active-lead-monitor'
  | 'lead-resurrection-agent';

interface Variable {
  key: string;
  value: string;
  type: 'text' | 'select' | 'duration' | 'number' | 'multi-select';
}

interface Directive {
  template: string;
  variables: Variable[];
}

interface AgentDirectiveFeedProps {
  agent: AgentId;
  onDirty?: () => void;
}

const AGENT_DIRECTIVES: Record<AgentId, Directive[]> = {
  'active-deal-guardian': [
    {
      template: 'Flag deals as {status} if no activity for {days}.',
      variables: [
        { key: 'status', value: 'Stalled', type: 'select' },
        { key: 'days', value: '7 Days', type: 'duration' },
      ],
    },
    {
      template: 'Alert if a {taskType} is overdue by {threshold}.',
      variables: [
        { key: 'taskType', value: 'Task', type: 'select' },
        { key: 'threshold', value: '> 3 Days', type: 'duration' },
      ],
    },
    {
      template: 'Flag deals with {sentiment} but no follow-up within {hours}.',
      variables: [
        { key: 'sentiment', value: 'Positive Sentiment', type: 'select' },
        { key: 'hours', value: '48 Hours', type: 'duration' },
      ],
    },
    {
      template: 'Warn me if a deal stays in {stage} stage for longer than {days}.',
      variables: [
        { key: 'stage', value: 'Negotiation', type: 'select' },
        { key: 'days', value: '14 Days', type: 'duration' },
      ],
    },
  ],
  'active-lead-monitor': [
    {
      template: 'Flag {leadType} if not contacted within {hours}.',
      variables: [
        { key: 'leadType', value: 'New Leads', type: 'select' },
        { key: 'hours', value: '4 Hours', type: 'duration' },
      ],
    },
    {
      template: 'Alert if a {taskType} is overdue by {threshold}.',
      variables: [
        { key: 'taskType', value: 'Call/Meeting Task', type: 'select' },
        { key: 'threshold', value: '> 24 Hours', type: 'duration' },
      ],
    },
    {
      template: 'Flag leads with {sentiment} but no follow-up within {hours}.',
      variables: [
        { key: 'sentiment', value: 'Positive Sentiment', type: 'select' },
        { key: 'hours', value: '24 Hours', type: 'duration' },
      ],
    },
    {
      template: 'Identify leads as {status} if attempted fewer than {attempts} in the first week.',
      variables: [
        { key: 'status', value: 'Leaking', type: 'select' },
        { key: 'attempts', value: '3 times', type: 'number' },
      ],
    },
  ],
  'deal-segments-agent': [
    {
      template: 'Analyze {dealType} deals from {timeframe}.',
      variables: [
        { key: 'dealType', value: 'Closed Lost', type: 'select' },
        { key: 'timeframe', value: 'Last Quarter', type: 'select' },
      ],
    },
    {
      template: 'Identify clusters of deals lost due to {reasons}.',
      variables: [{ key: 'reasons', value: 'Pricing, Competitors', type: 'multi-select' }],
    },
    {
      template: 'Surface lost deals where client reacted positively to {features}.',
      variables: [{ key: 'features', value: 'Product Features', type: 'select' }],
    },
  ],
  'lead-resurrection-agent': [
    {
      template: 'Scan {leadType} inactive for {duration}.',
      variables: [
        { key: 'leadType', value: 'Cold Leads', type: 'select' },
        { key: 'duration', value: '> 90 Days', type: 'duration' },
      ],
    },
    {
      template: 'Resurrect leads that had a {interaction} but no next step.',
      variables: [{ key: 'interaction', value: 'Positive Discussion', type: 'select' }],
    },
    {
      template: 'Alert me if a cold lead clicks a link in {source}.',
      variables: [{ key: 'source', value: 'Marketing Emails', type: 'select' }],
    },
  ],
};

export const AgentDirectiveFeed = ({ agent, onDirty }: AgentDirectiveFeedProps) => {
  const [directiveValues, setDirectiveValues] = useState<Record<string, Record<string, string>>>(
    () => {
      const initial: Record<string, Record<string, string>> = {};
      AGENT_DIRECTIVES[agent].forEach((directive, idx) => {
        initial[idx] = {};
        directive.variables.forEach((v) => {
          initial[idx][v.key] = v.value;
        });
      });
      return initial;
    }
  );

  const handleValueChange = (directiveIdx: number, varKey: string, newValue: string) => {
    setDirectiveValues((prev) => ({
      ...prev,
      [directiveIdx]: {
        ...prev[directiveIdx],
        [varKey]: newValue,
      },
    }));
    onDirty?.();
  };

  const renderDirective = (directive: Directive, idx: number) => {
    const values = directiveValues[idx] || {};
    const parts = directive.template.split(/(\{[^}]+\})/g);

    return (
      <div key={idx} className="py-5 border-b border-gray-100 last:border-0">
        <p className="text-base text-gray-700 leading-relaxed">
          {parts.map((part, partIdx) => {
            const match = part.match(/\{([^}]+)\}/);
            if (match) {
              const varKey = match[1];
              const variable = directive.variables.find((v) => v.key === varKey);
              if (variable) {
                return (
                  <MagicInput
                    key={partIdx}
                    value={values[varKey] || variable.value}
                    onChange={(newVal) => handleValueChange(idx, varKey, newVal)}
                    type={variable.type === 'number' ? 'number' : 'text'}
                  />
                );
              }
            }
            return <span key={partIdx}>{part}</span>;
          })}
        </p>
      </div>
    );
  };

  const directives = AGENT_DIRECTIVES[agent];

  return (
    <div className="space-y-0">
      {directives.map((directive, idx) => renderDirective(directive, idx))}
    </div>
  );
};
