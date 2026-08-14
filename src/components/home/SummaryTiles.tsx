/**
 * SummaryTiles Component
 *
 * Displays 4 metric tiles at the top of the home screen:
 * - At Risk (red)
 * - Stalled (amber)
 * - Resurrect Potential (green)
 * - Total Pipeline (blue)
 */

import { AlertTriangle, Clock, TrendingUp, Wallet } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import type { GlobalMetrics } from '@/lib/findings';
import { formatCurrencyWithZero } from '@/lib/currency';

interface SummaryTilesProps {
  metrics: GlobalMetrics;
}

interface TileConfig {
  label: string;
  icon: React.ElementType;
  getValue: (metrics: GlobalMetrics) => { count: number; value: string };
  colors: {
    iconBg: string;
    iconText: string;
  };
}

const TILE_CONFIG: TileConfig[] = [
  {
    label: 'At Risk',
    icon: AlertTriangle,
    getValue: (m) => ({
      count: m.atRiskCount,
      value: formatCurrencyWithZero(m.atRiskValue, m.currency),
    }),
    colors: {
      iconBg: 'bg-red-100',
      iconText: 'text-red-600',
    },
  },
  {
    label: 'Stalled',
    icon: Clock,
    getValue: (m) => ({
      count: m.stalledCount,
      value: formatCurrencyWithZero(m.stalledValue, m.currency),
    }),
    colors: {
      iconBg: 'bg-amber-100',
      iconText: 'text-amber-600',
    },
  },
  {
    label: 'Resurrect Potential',
    icon: TrendingUp,
    getValue: (m) => ({
      count: m.resurrectCount,
      value: formatCurrencyWithZero(m.resurrectValue, m.currency),
    }),
    colors: {
      iconBg: 'bg-emerald-100',
      iconText: 'text-emerald-600',
    },
  },
  {
    label: 'Total Pipeline',
    icon: Wallet,
    getValue: (m) => ({ count: 0, value: formatCurrencyWithZero(m.totalValue, m.currency) }),
    colors: {
      iconBg: 'bg-primary/20',
      iconText: 'text-primary',
    },
  },
];

export const SummaryTiles = ({ metrics }: SummaryTilesProps) => {
  return (
    <div className="grid grid-cols-4 gap-4">
      {TILE_CONFIG.map((tile) => {
        const { count, value } = tile.getValue(metrics);
        const Icon = tile.icon;

        return (
          <Card key={tile.label} className="bg-background border border-border shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-start gap-3">
                <div className={`p-2 rounded-lg ${tile.colors.iconBg}`}>
                  <Icon className={`w-5 h-5 ${tile.colors.iconText}`} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-muted-foreground font-medium">{tile.label}</p>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className="text-2xl font-bold text-foreground">{value}</span>
                    {count > 0 && (
                      <span className="text-sm text-muted-foreground">{count} items</span>
                    )}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
};
