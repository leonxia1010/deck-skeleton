export function keepTextInTab(key: string, text: string | null): void {
  try {
    if (text === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, text);
  } catch {}
}
export function keptTextInTab(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
export function keepInTab(key: string, value: unknown): void {
  keepTextInTab(key, value === null ? null : JSON.stringify(value));
}
export function keptInTab<T>(key: string): T | null {
  try {
    return JSON.parse(keptTextInTab(key) ?? "null");
  } catch {
    return null;
  }
}
