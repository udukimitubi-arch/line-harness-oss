/** postback data の印。テンプレートでは once:<元のdata> と書く。送るときに once:<番号>:<元のdata> になる。 */
export const TAP_ONCE_PREFIX = 'once:';
const TAP_ONCE_STAMPED = /^once:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):/;

export function stampTapOnceKey(contents: unknown): void {
  let key: string | null = null;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object') return;
    const obj = node as Record<string, unknown>;
    const action = obj.action as Record<string, unknown> | undefined;
    if (action && action.type === 'postback' && typeof action.data === 'string'
      && action.data.startsWith(TAP_ONCE_PREFIX) && !TAP_ONCE_STAMPED.test(action.data)) {
      key ??= crypto.randomUUID();
      action.data = `${TAP_ONCE_PREFIX}${key}:${action.data.slice(TAP_ONCE_PREFIX.length)}`;
    }
    for (const v of Object.values(obj)) if (v && typeof v === 'object') walk(v);
  };
  walk(contents);
}

/** 押されたpostbackの data を、番号と元のdataに分ける。once: の印が無ければ null。 */
export function parseTapOnceData(data: string): { key: string | null; data: string } | null {
  if (!data.startsWith(TAP_ONCE_PREFIX)) return null;
  const m = data.match(TAP_ONCE_STAMPED);
  if (m) return { key: m[1], data: data.slice(m[0].length) };
  return { key: null, data: data.slice(TAP_ONCE_PREFIX.length) };
}
