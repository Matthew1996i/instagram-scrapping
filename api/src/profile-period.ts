import type { ReadDatabaseService } from './read-database.service';
import type { RegistrationDatabaseService } from './registration-database.service';
import type { MonitoringReadService } from './monitoring-read.service';
import type { AudienceRange } from './profile-audience';
import { analyzePeriod, cacheId } from './jev-period-analysis';
import { periodDataCache } from './period-data-cache';

export function profilePeriod(database: ReadDatabaseService, store: RegistrationDatabaseService,
  monitoring: MonitoringReadService, username: string, range: AudienceRange, needsFreshShape = false) {
  return periodDataCache(store.database.collection('audience_period_dashboard'), `brand-sentiment-v4:${cacheId(username, range)}`, async () => {
    const data = await monitoring.registeredProfileAudience(username, range);
    const analysis = await analyzePeriod(database, username, range, undefined,
      store.database.collection('audience_period_analysis'), store.database.collection('settings'), data);
    return { ...data, analysis };
  }, { minVersion: needsFreshShape ? 5 : 4 });
}
