/** 读取 DSH volatile 或普通配置字段。 */
export function readVolatile(config, key, fallback) {
    const raw = config?.[key];
    if (raw === undefined || raw === null)
        return fallback;
    if (typeof raw === "object" && "get" in raw && typeof raw.get === "function") {
        const val = raw.get();
        return val === undefined || val === null ? fallback : val;
    }
    return raw;
}
/** 安全读取 Cordis 可选服务（不触发缺失 inject 断言）。 */
export function getOptionalService(ctx, name) {
    if (!ctx)
        return undefined;
    try {
        if (ctx.reflect && typeof ctx.reflect.get === "function") {
            return ctx.reflect.get(name, false);
        }
        if (typeof ctx.get === "function") {
            return ctx.get(name);
        }
        return ctx[name];
    }
    catch {
        return undefined;
    }
}
