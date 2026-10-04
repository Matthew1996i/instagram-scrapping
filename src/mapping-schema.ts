import { Schema } from 'mongoose';

export const mappingCheckpointSchema = new Schema({
  version: { type: Number, enum: [1], required: true },
  status: { type: String, enum: ['complete'], required: true },
  completedAt: { type: String, required: true }, contentHash: { type: String, required: true },
  metrics: Schema.Types.Mixed, storedComments: { type: Number, min: 0 },
  unavailableMetrics: [String], commentsComplete: Boolean, repliesComplete: Boolean,
}, { _id: false });

export const mappingDivergenceSchema = new Schema({
  _id: String, version: { type: Number, enum: [1], required: true }, shortcode: { type: String, required: true },
  observedAt: { type: String, required: true }, resolvedAt: String,
  status: { type: String, enum: ['pending', 'pending_comments', 'unchanged', 'resolved'], required: true },
  differences: [{ _id: false, field: String, stored: Number, observed: Number,
    reason: { type: String, enum: ['missing', 'changed'] } }], unavailableMetrics: [String],
}, { versionKey: false, autoIndex: false });
