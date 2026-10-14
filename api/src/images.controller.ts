import { BadGatewayException, BadRequestException, Controller, Get, NotFoundException, Param, Query, Res } from '@nestjs/common';
import sharp from 'sharp';
import type { ServerResponse } from 'node:http';
import { RegistrationDatabaseService } from './registration-database.service';
import { avatarBytes, type SavedAvatar } from './profile-avatar-cache';
import { ReadDatabaseService } from './read-database.service';
import { validateShortcode, validateUsername } from './config';

const thumbnails = new Map<string, { body: Buffer; expires: number }>();
/** Public image delivery, matching the previous public frontend proxy. Files are never stored. */
@Controller()
export class ImagesController {
  constructor(private readonly database: ReadDatabaseService, private readonly store?: RegistrationDatabaseService) {}
  @Get('images')
  async image(@Query('src') src: string | undefined, @Query('post') raw: string | undefined,
    @Query('position') rawPosition: string | undefined, @Query('width') rawWidth: string | undefined, @Res() response: ServerResponse) {
    let source = src;
    if (raw) {
      const shortcode = validateShortcode(raw), position = Number(rawPosition ?? 0);
      if (!Number.isSafeInteger(position) || position < 0 || position > 19)
        throw new BadRequestException('Invalid image position');
      const post = await this.database.collection('posts').findOne({ _id: shortcode } as any,
        { projection: { media: 1, 'publishedSnapshot.media': 1, 'preview.imageUrl': 1 } });
      const media = post?.publishedSnapshot?.media ?? post?.media;
      source = media?.assets?.find((asset: any) => asset.position === position)?.imageUrl ??
        (position === 0 ? media?.imageUrl ?? post?.preview?.imageUrl : undefined);
    }
    if (!source) throw new NotFoundException('Image URL not captured');
    const width = Number(rawWidth ?? 640);
    if (![64, 96, 160, 320, 640, 1080].includes(width)) throw new BadRequestException('Invalid image width');
    return this.deliver(source, response, width);
  }
  @Get('profiles/:username/avatar')
  async avatar(@Param('username') raw: string, @Res() response: ServerResponse) {
    const username = validateUsername(raw);
    const [profile, saved] = await Promise.all([
      this.database.collection('profiles').findOne({ _id: username } as any, { projection: { imageUrl: 1 } }),
      this.store?.database.collection<SavedAvatar>('profile_avatar_cache').findOne({ _id: username }),
    ]);
    const cached = avatarBytes(saved);
    if (cached && (!profile?.imageUrl || saved?.source === profile.imageUrl)) return this.send(cached, response);
    if (!profile?.imageUrl) throw new NotFoundException('Avatar not captured');
    try {
      const body = await this.deliver(profile.imageUrl, response, 96);
      await this.store?.database.collection<SavedAvatar>('profile_avatar_cache').updateOne({ _id: username },
        { $set: { body, source: profile.imageUrl, width: 96, cachedAt: new Date() } }, { upsert: true }).catch(() => undefined);
      return body;
    } catch (error) { if (cached) return this.send(cached, response); throw error; }
  }
  private send(body: Buffer, response: ServerResponse) {
    response.setHeader('Content-Type', 'image/webp');
    response.setHeader('Cache-Control', 'private, max-age=1800');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.end(body); return body;
  }
  private async deliver(source: string, response: ServerResponse, width: number) {
    let url: URL;
    try { url = new URL(source); } catch { throw new BadRequestException('Invalid image URL'); }
    if (source.length > 8192 || url.protocol !== 'https:' || url.port || url.username || url.password ||
      !/\.(?:fbcdn\.net|cdninstagram\.com)$/.test(url.hostname)) throw new BadRequestException('Invalid image host');
    const cacheKey = `${width}:${source}`;
    const cached = thumbnails.get(cacheKey);
    if (cached && cached.expires > Date.now()) return this.send(cached.body, response);
    try {
      const upstream = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
      const type = upstream.headers.get('content-type')?.split(';')[0] || '';
      if (!upstream.ok || !['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(type)) {
        await upstream.body?.cancel(); throw new Error('Image unavailable');
      }
      const reader = upstream.body?.getReader();
      if (!reader) throw new Error('Image unavailable');
      const chunks: Uint8Array[] = []; let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 5 * 1024 * 1024) { await reader.cancel(); throw new Error('Image too large'); }
        chunks.push(value);
      }
      const body = await sharp(Buffer.concat(chunks, size), { limitInputPixels: 25_000_000 }).rotate().resize({ width, height: width, fit: 'inside', withoutEnlargement: true }).webp({ quality: 65 }).toBuffer();
      if (thumbnails.size >= 100) thumbnails.delete(thumbnails.keys().next().value!);
      thumbnails.set(cacheKey, { body, expires: Date.now() + 1800_000 });
      return this.send(body, response);
    } catch { throw new BadGatewayException('Image temporarily unavailable'); }
  }
}
