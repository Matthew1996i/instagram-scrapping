import { Injectable, type MessageEvent } from '@nestjs/common';
import { Observable } from 'rxjs';
import { MonitoringReadService } from './monitoring-read.service';
import type { IdentityRequest } from './identity.guard';
import { officialProfile } from './official-profile';
import { readOnlyMode } from './read-only-mode';
@Injectable()
export class MonitoringLiveService {
  constructor(private readonly monitoring: MonitoringReadService) {}
  stream(request: IdentityRequest): Observable<MessageEvent> {
    return new Observable(observer => {
      let closed = false;
      void (async () => {
        if (readOnlyMode()) { observer.next({ data: { state: 'read_only' } }); return; }
        const profiles = await this.monitoring.registeredProfiles(request.identity.workspace);
        if (closed) return;
        observer.next({ data: { state: 'refreshing', remaining: profiles.length } });
        let failed = 0;
        for (let offset = 0; offset < profiles.length && !closed; offset += 3) {
          await Promise.all(profiles.slice(offset, offset + 3).map(async profile => {
            try {
              const updated = await officialProfile(request, profile.username, true);
              if (!closed) observer.next({ data: { state: 'updated', username: profile.username, profile: { username: profile.username, name: updated.name, followers: updated.followers, posts: updated.posts, fetchedAt: updated.fetchedAt } } });
            } catch (error) {
              failed++;
              if (!closed) observer.next({ data: { state: 'profile_error', username: profile.username,
                message: error instanceof Error ? error.message : 'Não foi possível atualizar este perfil pela Meta.' } });
            }
          }));
        }
        if (!closed) observer.next({ data: { state: failed ? 'partial' : 'complete', failed } });
      })().catch(() => { if (!closed) observer.next({ data: { state: 'unavailable' } }); })
        .finally(() => { if (!closed) observer.complete(); });
      return () => { closed = true; };
    });
  }
}
