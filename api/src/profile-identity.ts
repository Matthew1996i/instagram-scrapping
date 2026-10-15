import { ConflictException } from '@nestjs/common';
import type { Collection, Document } from 'mongodb';

type ProfileIdentity = Document & { _id: string; username: string; instagram_username?: string };
type ProfileIdentityReader = { collection<T extends Document = Document>(name: string): Collection<T> };

/** Resolve explicit corrected handles only. Dots and underscores are never interchangeable. */
export const resolveRegisteredProfileUsername = async (database: ProfileIdentityReader, username: string) => {
  const corrected = await database.collection<ProfileIdentity>('registered_profiles').find({
    instagram_username: username, username: { $ne: username },
  }, { projection: { username: 1 }, limit: 2, maxTimeMS: 5000 }).toArray();
  if (corrected.length > 1) throw new ConflictException('Este usuário está associado a mais de um cadastro. Revise a identificação dos perfis.');
  return corrected[0]?.username ?? username;
};
