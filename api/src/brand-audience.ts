import type { profilePeriod } from './profile-period';
import type { AudienceRange } from './profile-audience';
import { audienceTimezone, intentPatterns } from './profile-audience';
import type { CommentClassification } from './jev-comment-cache';
import { demandTopics } from './jev-demand-topics';

type UnitPeriod = { username: string; data: Awaited<ReturnType<typeof profilePeriod>> };
const normalize = (value: string) => value.trim().replace(/^@/, '').toLowerCase();
export function consolidateBrand(units: UnitPeriod[], members: string[], range: AudienceRange) {
  const owners = new Set(members.map(normalize));
  const comments = new Map<string, UnitPeriod['data']['comments'][number] & { units: string[] }>();
  const classifications = new Map<string, CommentClassification>();
  for (const unit of [...units].sort((a, b) => a.username.localeCompare(b.username))) {
    const analysis = new Map(unit.data.analysis.status === 'completed' ? unit.data.analysis.comments?.map(item => [item.id, item]) : []);
    for (const comment of unit.data.comments ?? []) {
      if (owners.has(normalize(comment.username))) continue;
      const id = `${comment.shortcode}:${comment.id}`, previous = comments.get(id);
      comments.set(id, { ...comment, question: comment.question ??
        new RegExp(`\\?|\\b(como|quanto|onde|qual|quais|posso|pode)\\b|${Object.values(intentPatterns).join('|')}`, 'i').test(comment.text),
        units: [...new Set([...(previous?.units ?? []), unit.username])] });
      if (!classifications.has(id) && analysis.has(comment.id)) classifications.set(id, analysis.get(comment.id)!);
    }
  }
  const items = [...comments.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const people = new Map<string, Set<string>>(), cells = new Map<string, { day: number; hour: number; count: number }>();
  const time = new Intl.DateTimeFormat('en-US', { timeZone: audienceTimezone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' });
  for (const comment of items) {
    const author = normalize(comment.username), posts = people.get(author) ?? new Set<string>();
    posts.add(comment.shortcode); people.set(author, posts);
    const parts = time.formatToParts(new Date(comment.createdAt));
    const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.find(part => part.type === 'weekday')!.value) + 1;
    const hour = Number(parts.find(part => part.type === 'hour')!.value), key = `${day}:${hour}`;
    const cell = cells.get(key) ?? { day, hour, count: 0 }; cell.count++; cells.set(key, cell);
  }
  const classified = items.flatMap(comment => classifications.has(`${comment.shortcode}:${comment.id}`)
    ? [classifications.get(`${comment.shortcode}:${comment.id}`)!] : []);
  const signals = { pricing: 0, booking: 0, contact: 0, intent: 0, uncertain: 0 };
  const sentiment = { positive: 0, neutral: 0, negative: 0, unclear: 0 };
  const topics = Object.fromEntries(Object.keys(demandTopics).map(topic => [topic, 0]));
  for (const comment of classified) {
    for (const key of ['pricing', 'booking', 'contact'] as const) if (comment[key] === 'yes') signals[key]++;
    if (['pricing', 'booking', 'contact'].some(key => comment[key as keyof CommentClassification] === 'yes')) signals.intent++;
    if (['pricing', 'booking', 'contact'].some(key => comment[key as keyof CommentClassification] === 'unclear')) signals.uncertain++;
    sentiment[comment.sentiment]++;
    if (comment.topic && Object.hasOwn(topics, comment.topic)) topics[comment.topic]++;
  }
  const from = range.from.toISOString(), to = range.to.toISOString();
  const complete = classified.length === items.length && units.every(unit => unit.data.analysis.status === 'completed');
  const topicsComplete = complete && units.every(unit => unit.data.analysis.topicsStatus !== 'failed') && classified.every(comment => comment.topic);
  return { from, to, timezone: audienceTimezone, comments: items, heatmap: [...cells.values()],
    people: { unique: people.size, recurrent: [...people.values()].filter(posts => posts.size >= 2).length },
    totals: { comments: items.length, posts: new Set(items.map(comment => comment.shortcode)).size,
      first: items.at(-1)?.createdAt ?? null, last: items[0]?.createdAt ?? null, ...signals },
    analysis: { status: complete ? 'completed' as const : 'failed' as const, from, to, total: items.length,
      processed: classified.length, signals, sentiment, comments: classified,
      topicsStatus: topicsComplete ? 'completed' as const : 'failed' as const,
      topics: topicsComplete ? topics : undefined } };
}
