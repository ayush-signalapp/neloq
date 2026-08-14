/**
 * Vertical Run Stepper Component
 *
 * Left sidebar stepper showing progress through the 4-step wizard:
 * 1. Select Cohort → 2. Preview → 3. Rules → 4. Launch
 */

import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

interface VerticalRunStepperProps {
  currentStep: number;
}

const STEPS = [
  { number: 1, label: 'Select Cohort' },
  { number: 2, label: 'Preview' },
  { number: 3, label: 'Rules' },
  { number: 4, label: 'Launch' },
];

export const VerticalRunStepper = ({ currentStep }: VerticalRunStepperProps) => {
  return (
    <div className="w-52 bg-white border-r border-slate-200 flex flex-col py-6 px-4">
      {STEPS.map((step, index) => {
        const isCompleted = currentStep > step.number;
        const isActive = currentStep === step.number;
        const isUpcoming = currentStep < step.number;

        return (
          <div key={step.number} className="flex flex-col">
            {/* Step Row */}
            <div className="flex items-center gap-3">
              {/* Circle */}
              <div
                className={cn(
                  'w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium transition-all flex-shrink-0',
                  isCompleted && 'bg-emerald-500 text-white',
                  isActive && 'bg-primary text-primary-foreground',
                  isUpcoming && 'bg-white text-slate-400 border-2 border-slate-200'
                )}
              >
                {isCompleted ? <Check className="w-4 h-4" /> : step.number}
              </div>
              {/* Label */}
              <span
                className={cn(
                  'text-sm font-medium transition-colors',
                  isCompleted && 'text-emerald-600',
                  isActive && 'text-primary font-semibold',
                  isUpcoming && 'text-slate-400'
                )}
              >
                {step.label}
              </span>
            </div>

            {/* Connector Line (except last step) */}
            {index < STEPS.length - 1 && (
              <div
                className={cn(
                  'w-0.5 h-6 ml-[15px] my-1 transition-colors',
                  isCompleted ? 'bg-emerald-500' : 'bg-slate-200'
                )}
              />
            )}
          </div>
        );
      })}
    </div>
  );
};
