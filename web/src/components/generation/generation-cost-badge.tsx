import { useMemo } from "react";

import { estimateImageGenerationCost, formatGenerationCostEstimate } from "@/lib/generation-cost-estimate";
import type { AiConfig } from "@/stores/use-config-store";

/** 生成前的费用预估；无法预估时什么都不显示。 */
export function GenerationCostBadge({ config, model, count, className }: { config: AiConfig; model: string; count: number; className?: string }) {
    const text = useMemo(() => formatGenerationCostEstimate(estimateImageGenerationCost(config, model, count)), [config, model, count]);
    if (!text) return null;
    return <span className={className ?? "siflux-image-gen-cost"} aria-live="polite">{text}</span>;
}