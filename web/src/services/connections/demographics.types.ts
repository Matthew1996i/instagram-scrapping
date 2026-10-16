export type DemographicSegment = { label: string; value: number };
export type AudienceDemographics = { audience: 'engaged' | 'followers'; timeframe: 'this_week' | 'this_month'; fetchedAt: string;
  status: 'available' | 'permission_required' | 'unavailable';
  segments: Record<'city' | 'country' | 'age' | 'gender', DemographicSegment[]> };
