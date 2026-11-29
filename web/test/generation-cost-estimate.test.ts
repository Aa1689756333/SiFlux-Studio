import { expect, test } from "bun:test";

import { estimateImageGenerationCost, formatGenerationCostEstimate, formatUSD } from "../src/lib/generation-cost-estimate";
import type { AiConfig } from "../src/stores/use-config-store";

function configWith(price: Record<string, unknown> | undefined, model = "siflux::0.03r-gpt-image-2.5-flare"): AiConfig {
    return {
        model,
        channels: [
            {
                id: "siflux",
                name: "SiFlux 服务",
                apiKey: "test",
                baseUrl: "https://api.siflux.cn/v1",
                models: ["0.03r-gpt-image-2.5-flare"],
                relayCatalog: price ? { version: 4, prices: { "0.03r-gpt-image-2.5-flare": price } } : undefined,
            },
        ],
    } as unknown as AiConfig;
}

test("按次计费按张数累加", () => {
    const config = configWith({ fixedPrice: 0.0045, quotaType: 0, ratio: 37.5, price: 0 });
    const estimate = estimateImageGenerationCost(config, "siflux::0.03r-gpt-image-2.5-flare", 3);
    expect(estimate.kind).toBe("per-call");
    if (estimate.kind !== "per-call") return;
    expect(estimate.unitUSD).toBeCloseTo(0.0045, 6);
    expect(estimate.totalUSD).toBeCloseTo(0.0135, 6);
    expect(formatGenerationCostEstimate(estimate)).toBe("预计 $0.0045 × 3 = $0.0135");
});

test("单张时只显示总价", () => {
    const config = configWith({ fixedPrice: 0.075, quotaType: 0, price: 0 });
    const estimate = estimateImageGenerationCost(config, "siflux::0.03r-gpt-image-2.5-flare", 1);
    expect(formatGenerationCostEstimate(estimate)).toBe("预计 $0.075");
});

test("按 token 计费的模型不显示预估", () => {
    const config = configWith({ fixedPrice: 0, quotaType: 0, ratio: 37.5, price: 0, unitPrices: { p: 4.2 } });
    const estimate = estimateImageGenerationCost(config, "siflux::0.03r-gpt-image-2.5-flare", 1);
    expect(estimate.kind).toBe("unknown");
    expect(formatGenerationCostEstimate(estimate)).toBe("");
});

test("没有价格数据时不显示预估", () => {
    const config = configWith(undefined);
    expect(estimateImageGenerationCost(config, "siflux::0.03r-gpt-image-2.5-flare", 1).kind).toBe("unknown");
    expect(formatGenerationCostEstimate({ kind: "unknown" })).toBe("");
});

test("金额格式化保留有效小数", () => {
    expect(formatUSD(0.0045)).toBe("$0.0045");
    expect(formatUSD(0.075)).toBe("$0.075");
    expect(formatUSD(1.5)).toBe("$1.5");
    expect(formatUSD(0)).toBe("$0");
});