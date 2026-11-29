export type CanvasWheelMode = "auto" | "zoom" | "pan";

export const CANVAS_WHEEL_MODE_STORAGE_KEY = "infinite-canvas:canvas-wheel-mode";
export const CANVAS_WHEEL_MODE_CHANGE_EVENT = "canvas:wheel-mode-change";

export const CANVAS_WHEEL_MODE_OPTIONS: { value: CanvasWheelMode; label: string; hint: string }[] = [
    { value: "auto", label: "自动", hint: "触控板平移、鼠标滚轮缩放" },
    { value: "zoom", label: "缩放", hint: "滚轮始终缩放画布" },
    { value: "pan", label: "平移", hint: "滚轮始终平移画布" },
];

type WheelModeStorage = Pick<Storage, "getItem" | "setItem">;

function wheelModeStorage(storage?: WheelModeStorage) {
    if (storage) return storage;
    if (typeof window === "undefined") return undefined;
    try {
        return window.localStorage;
    } catch {
        return undefined;
    }
}

export function normalizeCanvasWheelMode(value: unknown): CanvasWheelMode {
    return value === "zoom" || value === "pan" ? value : "auto";
}

export function readCanvasWheelMode(storage?: WheelModeStorage): CanvasWheelMode {
    try {
        return normalizeCanvasWheelMode(wheelModeStorage(storage)?.getItem(CANVAS_WHEEL_MODE_STORAGE_KEY));
    } catch {
        return "auto";
    }
}

export function writeCanvasWheelMode(mode: CanvasWheelMode, storage?: WheelModeStorage) {
    try {
        wheelModeStorage(storage)?.setItem(CANVAS_WHEEL_MODE_STORAGE_KEY, mode);
    } catch {
        // localStorage 不可用时保留内存状态，不阻断画布交互。
    }
}

export function publishCanvasWheelMode(mode: CanvasWheelMode) {
    writeCanvasWheelMode(mode);
    window.dispatchEvent(new CustomEvent(CANVAS_WHEEL_MODE_CHANGE_EVENT, { detail: { mode } }));
}

export function subscribeCanvasWheelMode(onChange: (mode: CanvasWheelMode) => void) {
    const handleChange = (event: Event) => onChange(normalizeCanvasWheelMode((event as CustomEvent<{ mode?: string }>).detail?.mode));
    const handleStorage = (event: StorageEvent) => {
        if (event.key === CANVAS_WHEEL_MODE_STORAGE_KEY) onChange(normalizeCanvasWheelMode(event.newValue));
    };
    window.addEventListener(CANVAS_WHEEL_MODE_CHANGE_EVENT, handleChange);
    window.addEventListener("storage", handleStorage);
    return () => {
        window.removeEventListener(CANVAS_WHEEL_MODE_CHANGE_EVENT, handleChange);
        window.removeEventListener("storage", handleStorage);
    };
}