'use server';
import { disconnectMonitoring, listConnections, getMonitoringStatus, authorizeConnection, disconnectConnection, lookupProfile, listConnectedProfiles, getConnectedProfile, getConnectedInsights, getConnectedDemographics } from './connections.service';
export async function readConnections() { return listConnections(); }
export async function connectInstagram(id?: string) { return authorizeConnection(id); }
export async function disconnectInstagram(id: string) { return disconnectConnection(id); }
export async function readProfilePreview(username: string) { return lookupProfile(username); }

export async function readConnectedProfiles() { return listConnectedProfiles(); }

export async function readConnectedProfile(username: string) { return getConnectedProfile(username); }

export async function readConnectedInsights(username: string, from: string, to: string) { return getConnectedInsights(username, from, to); }

export async function readConnectedDemographics(username: string, audience: 'engaged' | 'followers', timeframe: 'this_week' | 'this_month') {
  return getConnectedDemographics(username, audience, timeframe);
}

export async function enableMonitoring(id: string) { return authorizeConnection(id, 'discovery'); }

export async function readMonitoringStatus() { return getMonitoringStatus(); }

export async function removeMonitoringAuthorization(id: string) { return disconnectMonitoring(id); }
