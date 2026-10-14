import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brandEvidence, brandIndicators, changeLabel, comparisonTone } from '../src/services/brand/brand-insights';
import type { BrandAudience } from '../src/services/brand/brand.types';
const data = { people: { unique: 3 }, comments: [
  { id: 'q', shortcode: 'p', text: 'Qual valor?' }, { id: 'b', shortcode: 'p', text: 'Quero agendar' },
  { id: 'n', shortcode: 'p', text: 'Não gostei' },
], questions: { total: 2, answered: 1, evidence: [
  { id: 'q', shortcode: 'p', question: true, replies: 0 }, { id: 'b', shortcode: 'p', question: true, replies: 2 },
  { id: 'n', shortcode: 'p', question: false, replies: 0 },
] }, analysis: { status: 'completed', signals: { intent: 1 }, sentiment: { negative: 1 }, comments: [
  { id: 'q', booking: 'no', sentiment: 'neutral' }, { id: 'b', booking: 'yes', sentiment: 'neutral' },
  { id: 'n', booking: 'no', sentiment: 'negative' },
] } } as BrandAudience;
test('attention lists link questions, contextual booking intent and actual replies without mistaking negatives for questions', () => {
  assert.deepEqual(brandEvidence(data, 'unanswered').map(comment => comment.id), ['q']);
  assert.deepEqual(brandEvidence(data, 'booking'), []);
  assert.deepEqual(brandEvidence(data, 'negative').map(comment => comment.id), ['n']);
  assert.deepEqual(brandIndicators(data), { people: 3, intent: 1, negative: 1, unanswered: 1 });
});
test('comparisons handle zero baselines and unavailable analysis without fabricated percentage or values', () => {
  assert.equal(changeLabel(10, 5), '+100% · anterior: 5');
  assert.equal(changeLabel(5, 0), 'Anterior: 0 · +5');
  assert.equal(changeLabel(0, 0), 'Sem mudança · anterior: 0');
  assert.equal(changeLabel(5, null), 'Sem comparação disponível');
  assert.equal(brandIndicators({ ...data, analysis: { ...data.analysis!, status: 'failed' } }).intent, null);
});
test('comparison colors reflect whether an increase or reduction benefits that metric', () => {
  assert.equal(comparisonTone(20, 10, false), 'positive');
  assert.equal(comparisonTone(5, 10, false), 'negative');
  assert.equal(comparisonTone(5, 10, true), 'positive');
  assert.equal(comparisonTone(20, 10, true), 'negative');
  assert.equal(comparisonTone(10, 10, true), 'neutral');
  assert.equal(comparisonTone(null, 10, false), 'neutral');
});
