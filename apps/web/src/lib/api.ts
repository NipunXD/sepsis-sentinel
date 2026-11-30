export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8100";

let user = "rao";
export const setApiUser = (u: string) => {
  user = u;
};

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, opts: { method?: string; json?: unknown } = {}): Promise<T> {
  const hasBody = opts.json !== undefined;
  const res = await fetch(`${API}/api${path}`, {
    method: opts.method ?? (hasBody ? "POST" : "GET"),
    headers: { "X-User": user, ...(hasBody ? { "content-type": "application/json" } : {}) },
    body: hasBody ? JSON.stringify(opts.json) : undefined,
    cache: "no-store",
  });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const b = await res.json();
      msg = typeof b.detail === "string" ? b.detail : msg;
    } catch {}
    throw new ApiError(res.status, msg);
  }
  return res.json() as Promise<T>;
}
