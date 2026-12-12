/** Client pentru aplicația de tichete, cu contul de manager al botului (login la prima cerere și când expiră sesiunea). */
export class TicketsApi {
  private cookie = '';

  constructor(
    private readonly url: string,
    private readonly email: string,
    private readonly password: string,
  ) {}

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res = await this.send(method, path, body);
    if (res.status === 401) {
      await this.login();
      res = await this.send(method, path, body);
    }
    if (!res.ok) {
      const detail = await res.json().then((j: unknown) => { const d = (j as { detail?: unknown })?.detail; return typeof d === 'string' ? d : ''; }).catch(() => '');
      throw new Error(`tichete: HTTP ${res.status}${detail ? ` ${detail}` : ''}`);
    }
    return (await res.json()) as T;
  }

  private send(method: string, path: string, body?: unknown): Promise<Response> {
    return fetch(new URL(path, this.url), {
      method,
      headers: { ...(this.cookie ? { Cookie: this.cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  }

  private async login(): Promise<void> {
    const res = await fetch(new URL('/api/auth/login', this.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: this.email, password: this.password }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`tichete: login HTTP ${res.status}`);
    // Doar perechea nume=valoare din Set-Cookie (fără Path/HttpOnly/...).
    this.cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    if (!this.cookie) throw new Error('tichete: login fără cookie');
  }
}
