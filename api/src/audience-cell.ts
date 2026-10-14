import { BadRequestException } from '@nestjs/common';
import type { ReadDatabaseService } from './read-database.service';
import { audiencePipeline, audienceTimezone, type AudienceRange } from './profile-audience';

export type AudienceCell = { day: number; hour: number };
export function audienceCell(day?: string, hour?: string): AudienceCell | undefined {
  if (day === undefined && hour === undefined) return undefined;
  const d = Number(day), h = Number(hour);
  if (day === undefined || hour === undefined || !Number.isInteger(d) || d < 1 || d > 7 || !Number.isInteger(h) || h < 0 || h > 23)
    throw new BadRequestException('Invalid weekday or hour');
  return { day: d, hour: h };
}
export const cellMatch = (cell: AudienceCell) => ({ $match: { $expr: { $and: [
  { $eq: [{ $isoDayOfWeek: { date: '$eventAt', timezone: audienceTimezone } }, cell.day] },
  { $eq: [{ $hour: { date: '$eventAt', timezone: audienceTimezone } }, cell.hour] },
] } } });
export async function cellComments(database: ReadDatabaseService, username: string, range: AudienceRange, cell: AudienceCell, page: number) {
  const [result] = await database.collection('comments').aggregate([
    ...audiencePipeline(username, range).slice(0, 5), cellMatch(cell),
    { $sort: { eventAt: -1, _id: 1 } },
    { $facet: { total: [{ $count: 'count' }], items: [
      { $project: { _id: 0, id: '$_id', username: { $ifNull: ['$username', '$author.username'] }, text: 1, createdAt: '$eventAt', shortcode: 1 } }] } },
  ]).toArray();
  return { total: result?.total[0]?.count ?? 0, items: result?.items ?? [] };
}
