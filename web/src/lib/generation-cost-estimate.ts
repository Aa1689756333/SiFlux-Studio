import { modelOptionName, resolveModelChannel, type AiConfig } from "@/stores/use-config-store";

export type GenerationCostEstimate =
    | { kind: "per-call"; unitUSD: number; count: number; totalUSD: number }
    | { kind: "unknown" };

/** 读取模型在服务端价格表里的单次价格（美元）。 */
function perCallPrice(config: AiConfig, model: string): number {
    const channel = resolveModelChannel(config, model);
    const entry = channel?.relayCatalog?.prices?.[modelOptionName(model)];
    if (!entry) return 0;
    if (entry.fixedPrice && entry.fixedPrice > 0) return entry.fixedPrice;
    if (entry.quotaType === 1 && entry.price > 0) return entry.price;
    return 0;
}

/**
 * 生成前费用预估。
 * 只有按次计费的模型能算准；按 token/画质计费的模型返回 unknown，界面不展示数字。
 */
export function estimateImageGenerationCost(config: AiConfig, model: string, count: number): GenerationCostEstimate {
    const unit = perCallPrice(config, model);
    if (unit <= 0) return { kind: "unknown" };
    const quantity = Math.max(1, Math.floor(count || 1));
    return { kind: "per-call", unitUSD: unit, count: quantity, totalUSD: unit * quantity };
}

export function formatUSD(value: number) {
    if (value <= 0) return "$0";
    // 小额用 4 位小数，避免 0.075 被四舍五入成 0.07。
    const rounded = value < 1 ? Number(value.toFixed(4)) : Number(value.toFixed(2));
    return `$${rounded}`;
}

export function formatGenerationCostEstimate(estimate: GenerationCostEstimate) {
    if (estimate.kind !== "per-call") return "";
    const unit = formatUSD(estimate.unitUSD);
    const total = formatUSD(estimate.totalUSD);
    if (estimate.count <= 1) return `预计 ${total}`;
    return `预计 ${unit} × ${estimate.count} = ${total}`;
}