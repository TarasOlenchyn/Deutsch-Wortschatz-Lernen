// Map Supabase Auth / PostgREST errors to localized messages.
import { t, has } from './i18n.js';

const ALIASES = {
  email_exists: 'user_already_exists',
  over_sms_send_rate_limit: 'over_request_rate_limit',
  flow_state_expired: 'otp_expired',
  flow_state_not_found: 'otp_expired',
};

export function errorText(err) {
  if (!err) return '';
  if (err.name === 'AuthRetryableFetchError' || err.status === 0 || /Failed to fetch|NetworkError|Load failed/i.test(err.message || '')) {
    return t('err.network');
  }
  // PostgREST / Postgres errors (profile updates).
  if (err.code === '23514') return t('err.db.check');
  if (err.code === '22023') return t('err.db.tz');
  if (err.code === '42501') return t('err.db.forbidden');
  if (err.code === 'PGRST116' || err.code === 'P0002') return t('err.db.notFound');
  if (err.code === 'DW001') return t('err.db.selfAction');
  if (err.code === 'DW002') return t('err.db.lastAdmin');
  if (err.code === 'DW003') return t('err.db.tagUsed');
  if (err.code === 'DW004') return t('err.db.tagHasChildren');
  if (err.code === '42P01' || err.code === 'PGRST205') return t('err.db.missingTable');

  let code = err.code || err.error_code || '';
  code = ALIASES[code] || code;
  if (!code && /invalid login credentials/i.test(err.message || '')) code = 'invalid_credentials';
  if (!code && /email not confirmed/i.test(err.message || '')) code = 'email_not_confirmed';
  if (code && has('err.auth.' + code)) return t('err.auth.' + code);
  return t('err.unknown', { detail: err.message || code || '?' });
}
