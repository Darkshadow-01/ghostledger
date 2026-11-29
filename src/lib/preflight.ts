import type {
  BrokerRecord,
  BrokerSpec,
  PreflightResult,
  ProfileFieldValues,
  UserProfile,
} from '../types/ghostledger';
import { collectRequiredFields, validateBrokerSpec } from './brokers';

export function runPreFlight(params: {
  vaultUnlocked: boolean;
  profile: UserProfile | null;
  spec: BrokerSpec | undefined;
  record?: BrokerRecord;
  mode: 'scan' | 'opt_out';
}): PreflightResult {
  const { vaultUnlocked, profile, spec, record, mode } = params;

  if (!vaultUnlocked) {
    return {
      ok: false,
      code: 'VAULT_LOCKED',
      message: '[VAULT_LOCKED] Unlock your local privacy vault before running a broker workflow.',
      missing_fields: [],
      present_fields: [],
    };
  }

  if (!validateBrokerSpec(spec)) {
    return {
      ok: false,
      code: 'SPEC_INVALID',
      message: '[SPEC_INVALID] Broker specification failed validation.',
      missing_fields: [],
      present_fields: [],
    };
  }

  if (!profile) {
    return {
      ok: false,
      code: 'PROFILE_MISSING',
      message: '[PROFILE_MISSING] Save your local data profile in Profile & Vault before proceeding.',
      missing_fields: collectRequiredFields(spec),
      present_fields: [],
    };
  }

  const required = mode === 'scan' ? spec.required_fields : collectRequiredFields(spec);
  const missing: string[] = [];
  const present: string[] = [];

  for (const field of required) {
    if (field === 'profile_url') {
      const overrideUrl = profile.broker_profile_urls[spec.id]?.trim();
      const recordUrl = record?.profile_url?.trim();
      if (overrideUrl || recordUrl) {
        present.push('profile_url');
      } else {
        missing.push('profile_url');
      }
      continue;
    }

    const value = profile[field as keyof ProfileFieldValues];
    if (typeof value === 'string' && value.trim().length > 0) {
      present.push(field);
    } else {
      missing.push(field);
    }
  }

  if (missing.length > 0) {
    return {
      ok: false,
      code: 'PROFILE_INCOMPLETE',
      message: `[PROFILE_INCOMPLETE] Missing required field(s) for ${spec.name}: ${missing.join(', ')}.`,
      missing_fields: missing,
      present_fields: present,
    };
  }

  return {
    ok: true,
    missing_fields: [],
    present_fields: present,
  };
}

export interface BatchPreflightSummary {
  total: number;
  readyCount: number;
  blockedCount: number;
  missingFields: string[];
  blockedBrokers: Array<{ brokerId: string; brokerName: string; missing: string[] }>;
}

export function runBatchPreFlight(params: {
  specs: BrokerSpec[];
  records: Record<string, BrokerRecord>;
  profile: UserProfile | null;
  mode?: 'scan' | 'opt_out';
}): BatchPreflightSummary {
  const mode = params.mode ?? 'scan';
  const missingSet = new Set<string>();
  const blockedBrokers: Array<{ brokerId: string; brokerName: string; missing: string[] }> = [];
  let readyCount = 0;

  for (const spec of params.specs) {
    const res = runPreFlight({
      vaultUnlocked: true,
      profile: params.profile,
      spec,
      record: params.records[spec.id],
      mode,
    });
    if (res.ok) {
      readyCount += 1;
    } else {
      for (const f of res.missing_fields) {
        missingSet.add(f);
      }
      blockedBrokers.push({
        brokerId: spec.id,
        brokerName: spec.name,
        missing: res.missing_fields,
      });
    }
  }

  return {
    total: params.specs.length,
    readyCount,
    blockedCount: params.specs.length - readyCount,
    missingFields: Array.from(missingSet),
    blockedBrokers,
  };
}
