import { BadGatewayException, BadRequestException, Controller, Get, NotFoundException, Param, Query, Req, Res } from '@nestjs/common';
import sharp from 'sharp';
import { imageExpiry } from './image-expiry';
import type { ServerResponse } from 'node:http';
import { RegistrationDatabaseService } from './registration-database.service';
import { avatarBytes, avatarFresh, type SavedAvatar } from './profile-avatar-cache';
import { ReadDatabaseService } from './read-database.service';
import { validateShortcode, validateUsername } from './config';
import { officialStories } from './official-insights';
import { officialDetails } from './official-profile-details';
import { officialProfile } from './official-profile';
import type { IdentityRequest } from './identity.guard';
import { cachedImageBytes, type CachedImage } from './image-persistence';

const thumbnails = new Map<string, { body: Buffer; expires: number; validity: ReturnType<typeof imageExpiry> }>();
/** IAM guards apply before image lookup; persistent derivatives survive upstream link expiration. */
@Controller()
export class ImagesController {
  constructor(private readonly database: ReadDatabaseService, private readonly store?: RegistrationDatabaseService) {}
  @Get('images')
  async image(@Query('src') src: string | undefined, @Query('post') raw: string | undefined,
    @Query('position') rawPosition: string | undefined, @Query('width') rawWidth: string | undefined, @Res() response: ServerResponse) {
    let source = src, persistentKey: string | undefined;
    if (raw) {
      const shortcode = validateShortcode(raw), position = Number(rawPosition ?? 0);
      if (!Number.isSafeInteger(position) || position < 0 || position > 19)
        throw new BadRequestException('Invalid image position');
      const post = await this.database.collection('posts').findOne({ _id: shortcode } as any,
        { projection: { media: 1, 'publishedSnapshot.media': 1, 'preview.imageUrl': 1 } });
      const media = post?.publishedSnapshot?.media ?? post?.media;
      source = media?.assets?.find((asset: any) => asset.position === position)?.imageUrl ??
        (position === 0 ? media?.imageUrl ?? post?.preview?.imageUrl : undefined);
      persistentKey = `post:${shortcode}:${position}:${rawWidth ?? 640}`;
    }
    if (!source) throw new NotFoundException('Image URL not captured');
    const width = Number(rawWidth ?? 640);
    if (![64, 96, 160, 320, 640, 1080].includes(width)) throw new BadRequestException('Invalid image width');
    return persistentKey ? this.persisted(source, persistentKey, response, width) : this.deliver(source, response, width);
  }
  @Get('instagram-official/story-media')
  async storyMedia(@Req() request: IdentityRequest, @Query('username') raw: string, @Query('storyId') storyId: string, @Res() response: ServerResponse) {
    const username = validateUsername(raw.trim().replace(/^@/, '').toLowerCase());
    if (!/^\d{1,40}$/.test(storyId)) throw new BadRequestException('Story inválido.');
    const result = await officialStories(request, username, storyId) as { url: string };
    return this.persisted(result.url, `official-story:${request.identity.workspace.id}:${username}:${storyId}`, response, 320);
  }
  @Get('instagram-official/media')
  async officialMedia(@Req() request: IdentityRequest, @Query('username') raw: string,
    @Query('mediaId') mediaId: string, @Res() response: ServerResponse) {
    const username = validateUsername(raw.trim().replace(/^@/, '').toLowerCase());
    if (!/^\d{1,40}$/.test(mediaId)) throw new BadRequestException('Publicação inválida.');
    const profile = await officialDetails(request, username, true);
    const media = profile.media?.data?.find(item => item.id === mediaId);
    if (!media) throw new NotFoundException('Publicação não encontrada neste perfil.');
    const child = media.children?.data?.[0];
    const source = media.thumbnail_url || (media.media_type !== 'VIDEO' ? media.media_url : undefined) || child?.thumbnail_url ||
      (child?.media_type !== 'VIDEO' ? child?.media_url : undefined);
    if (!source) throw new NotFoundException('Imagem não disponível.');
    return this.persisted(source, `official:${request.identity.workspace.id}:${username}:${mediaId}`, response, 640);
  }
  @Get('instagram-official/avatar')
  async lookupAvatar(@Req() request: IdentityRequest, @Query('username') raw: string, @Res() response: ServerResponse, @Query('connected') connected?: string) {
    const username = validateUsername(raw.trim().replace(/^@/, '').toLowerCase());
    const source = connected === '1' ? (await officialDetails(request, username, true)).profile_picture_url : (await officialProfile(request, username)).imageUrl;
    if (!source) throw new NotFoundException('Foto não disponível na API.');
    if (source.startsWith('data:image/webp;base64,')) return this.send(Buffer.from(source.slice(23), 'base64'), response);
    return this.persisted(source, `preview:${request.identity.workspace.id}:${username}`, response, 96);
  }
  @Get('profiles/:username/avatar')
  async avatar(@Param('username') raw: string, @Res() response: ServerResponse) {
    const username = validateUsername(raw);
    const [profile, saved] = await Promise.all([
      this.database.collection('profiles').findOne({ _id: username } as any, { projection: { imageUrl: 1 } }),
      this.store?.database.collection<SavedAvatar>('profile_avatar_cache').findOne({ _id: username }),
    ]);
    const cached = avatarBytes(saved);
    if (cached && avatarFresh(saved)) return this.send(cached, response);
    if (!profile?.imageUrl) throw new NotFoundException('Avatar not captured');
    try {
      let validity = imageExpiry(new Headers());
      const body = await this.deliver(profile.imageUrl, response, 96, value => { validity = value; });
      await this.store?.database.collection<SavedAvatar>('profile_avatar_cache').updateOne({ _id: username },
        { $set: { body, source: profile.imageUrl, width: 96, cachedAt: new Date(), ...validity } }, { upsert: true }).catch(() => undefined);
      return body;
    } catch (error) { if (cached && avatarFresh(saved)) return this.send(cached, response); throw error; }
  }
  private send(body: Buffer, response: ServerResponse) {
    response.setHeader('Content-Type', 'image/webp');
    response.setHeader('Cache-Control', 'private, max-age=1800');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.end(body); return body;
  }
  private async persisted(source: string, key: string, response: ServerResponse, width: number) {
    const collection = this.store?.database.collection<CachedImage>('media_image_cache');
    const saved = await collection?.findOne({ _id: key });
    const cached = key.startsWith('preview:') && (!saved?.expiresAt || !(new Date(saved.expiresAt).getTime() > Date.now())) ? null : cachedImageBytes(saved);
    if (cached && key.startsWith('preview:')) return this.send(cached, response);
    if (cached && saved?.source === source && Date.now() - saved.cachedAt.getTime() < 3600_000) return this.send(cached, response);
    try {
      let validity = imageExpiry(new Headers());
      const body = await this.deliver(source, response, width, value => { validity = value; });
      if (body.length <= 1024 * 1024) await collection?.updateOne({ _id: key }, { $set: { source, body, cachedAt: new Date(),
        ...validity } }, { upsert: true }).catch(() => undefined);
      return body;
    } catch (error) { if (cached) return this.send(cached, response); throw error; }
  }
  private async deliver(source: string, response: ServerResponse, width: number, onValidity?: (value: ReturnType<typeof imageExpiry>) => void) {
    let url: URL;
    try { url = new URL(source); } catch { throw new BadRequestException('Invalid image URL'); }
    if (source.length > 8192 || url.protocol !== 'https:' || url.port || url.username || url.password ||
      !/\.(?:fbcdn\.net|cdninstagram\.com)$/.test(url.hostname)) throw new BadRequestException('Invalid image host');
    const cacheKey = `${width}:${source}`;
    const cached = thumbnails.get(cacheKey);
    if (cached && cached.expires > Date.now()) { onValidity?.(cached.validity); return this.send(cached.body, response); }
    try {
      const upstream = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
      const type = upstream.headers.get('content-type')?.split(';')[0] || '';
      if (!upstream.ok || !['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(type)) {
        await upstream.body?.cancel(); throw new Error('Image unavailable');
      }
      const validity = imageExpiry(upstream.headers); onValidity?.(validity);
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
      thumbnails.set(cacheKey, { body, expires: Math.min(Date.now() + 1800_000, validity.expiresAt.getTime()), validity });
      return this.send(body, response);
    } catch { throw new BadGatewayException('Image temporarily unavailable'); }
  }
}
