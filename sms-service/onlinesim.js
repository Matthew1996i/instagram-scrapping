const BASE_URL = 'https://onlinesim.io/api/getFreeList';

export class ProviderError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProviderError';
  }
}

export class OnlineSim {
  constructor(fetchImpl = fetch) {
    this.fetchImpl = fetchImpl;
  }

  async request(params = {}) {
    const url = new URL(BASE_URL);
    url.searchParams.set('lang', 'en');
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, String(value));

    let response;
    try {
      response = await this.fetchImpl(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new ProviderError('SMS provider unavailable');
    }
    if (!response.ok) throw new ProviderError('SMS provider unavailable');

    let data;
    try {
      data = await response.json();
    } catch {
      throw new ProviderError('Invalid SMS provider response');
    }
    if (!data || data.response !== 1) throw new ProviderError('SMS provider rejected request');
    return data;
  }

  async countries() {
    const data = await this.request();
    if (!Array.isArray(data.countries)) throw new ProviderError('Invalid country list');
    return data.countries.map(item => ({
      code: item.country,
      name: item.country_text,
    })).filter(item => Number.isSafeInteger(item.code) && typeof item.name === 'string');
  }

  async numbers(country) {
    const data = await this.request({ country });
    if (!data.numbers || typeof data.numbers !== 'object' || Array.isArray(data.numbers)) {
      throw new ProviderError('Invalid number list');
    }
    return Object.entries(data.numbers).flatMap(([localNumber, item]) => {
      if (!/^\d{5,15}$/.test(localNumber) || item?.country !== country || item.is_archive) return [];
      const digits = String(item.full_number ?? '').replace(/^\+/, '');
      if (!/^\d{7,15}$/.test(digits)) return [];
      return [{ country, localNumber, phoneNumber: `+${digits}` }];
    });
  }

  async messages(country, localNumber, since) {
    const data = await this.request({ country, number: localNumber, count: 100 });
    if (!Array.isArray(data.messages?.data)) throw new ProviderError('Invalid message list');
    return data.messages.data.flatMap(item => {
      if (typeof item.text !== 'string' || typeof item.created_at !== 'string') return [];
      const receivedAt = new Date(item.created_at);
      if (Number.isNaN(receivedAt.getTime()) || (since && receivedAt < since)) return [];
      return [{ id: String(item.id ?? ''), text: item.text, receivedAt: receivedAt.toISOString() }];
    });
  }
}
