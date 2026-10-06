import type { Page } from 'playwright';

// Read only the target profile header, never captions, recommendations or the viewer.
export async function browserProfileDetails(page: Page, username: string) {
  if (new URL(page.url()).pathname.split('/')[1]?.toLowerCase() !== username.toLowerCase()) return {};
  const more = page.locator('main header').getByRole('button', { name: /^(mais|more)$/i }).first();
  if (await more.count()) await more.click({ timeout: 2000 }).catch(() => undefined);
  return page.evaluate(async (username) => {
    const header = document.querySelector('main header');
    if (!header) return {};
    const photo = Array.from(header.querySelectorAll<HTMLImageElement>('img')).find(img =>
      img.alt.toLowerCase().includes(username.toLowerCase()));
    const biographyNode = Array.from(header.querySelectorAll<HTMLElement>('span[dir="auto"]')).find(node =>
      Array.from(node.children).some(child => child.tagName === 'BR') &&
      !node.querySelector('[role="button"]'));
    const biography = biographyNode?.innerText?.trim();
    let externalUrl: string | undefined;
    for (const node of Array.from(header.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
      try {
        let url = new URL(node.href);
        if (url.hostname === 'l.instagram.com' && url.searchParams.get('u')) url = new URL(url.searchParams.get('u')!);
        if (url.protocol === 'https:' && !/(^|\.)instagram\.com$/.test(url.hostname)) { externalUrl = url.href; break; }
      } catch { /* Incomplete link; retain the stored value. */ }
    }
    if (!externalUrl) for (const button of Array.from(header.querySelectorAll('button, button div'))) {
      const text = button.textContent?.trim().replace(/\s+(?:e mais|and)\s+\d+.*$/i, '');
      if (text && /^[a-z0-9.-]+\.[a-z]{2,}\/[a-z0-9_./-]+$/i.test(text)) { externalUrl = `https://${text}`; break; }
    }
    return {
      ...(biography && !/\.\.\.|…/.test(biography) ? { biography, description: biography } : {}),
      ...(externalUrl ? { externalUrl } : {}),
      ...(photo?.complete && photo.naturalWidth > 0 && photo.currentSrc.startsWith('https:') ? { imageUrl: photo.currentSrc } : {}),
    };
  }, username);
}
