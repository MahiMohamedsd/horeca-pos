/**
 * Licence activation by the restaurant's manager with the one-time code issued by Evolvit IT
 * (LIC-02). Shown in the back office until the licence is active.
 */
import { useState } from 'react';
import { useAuth } from '../../app/auth';
import { Field, useAction } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';

export function Activation() {
  const { t } = useI18n();
  const { restaurant, refreshRestaurant } = useAuth();
  const { busy, run } = useAction();
  const [code, setCode] = useState('');
  if (!restaurant || restaurant.licenceStatus !== 'NOT_ACTIVATED') return null;
  return (
    <div className="card stack" style={{ marginBottom: 16 }}>
      <h2>{t('activation.title')}</h2>
      <p className="muted" style={{ margin: 0 }}>{t('activation.hint')}</p>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <Field label={t('activation.code')}><input className="input num" autoCapitalize="characters" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
        <button className="btn primary" disabled={busy || !code.trim()} onClick={async () => {
          if (await run(() => api('POST', '/api/activation', { code: code.trim() }), t('activation.done')) !== undefined) await refreshRestaurant();
        }}>{t('activation.activate')}</button>
      </div>
    </div>
  );
}
