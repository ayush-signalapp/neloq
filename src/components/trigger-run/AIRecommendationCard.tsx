/**
 * AI Recommendation Card
 *
 * Reusable card for agent-led recommendations throughout the wizard.
 * Uses warm brand palette with Sparkles icon.
 */

import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';

interface AIRecommendationCardProps {
  title: string;
  content: string | React.ReactNode;
  primaryAction?: { label: string; onClick: () => void };
  className?: string;
}

export const AIRecommendationCard = ({
  title,
  content,
  primaryAction,
  className,
}: AIRecommendationCardProps) => {
  return (
    <Card className={`border-stone-200 shadow-sm ${className}`}>
      <CardHeader className="pb-3 bg-gradient-to-r from-stone-50 to-stone-100 rounded-t-lg">
        <div className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-primary" />
          <h3 className="font-semibold text-base text-slate-900">{title}</h3>
        </div>
      </CardHeader>
      <CardContent className="pt-4 pb-4">
        <div className="text-sm text-slate-700 leading-relaxed">{content}</div>
        {primaryAction && (
          <div className="mt-4">
            <Button size="sm" onClick={primaryAction.onClick}>
              {primaryAction.label}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
