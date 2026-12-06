'use client';
import { useEffect, useState } from 'react';
import { CAlert, CButton, CFormInput, CFormLabel, CFormSelect, CFormTextarea, CModal, CModalBody, CModalFooter, CModalHeader, CModalTitle } from '@coreui/react';
import { OUTCOMES } from '@/lib/domain';
import type { VisitRow } from '@/lib/queries';

/** The restaurant the visit is for. */
export interface VisitTarget { id: string; name: string }

/** Today in the viewer's time zone, as YYYY-MM-DD. */
const localToday = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};
const EMPTY = { visited_on: '', outcome: 'met_owner', next_step: '', note: '' };

export function LogVisitModal({ target, planId, rep, onClose, onSaved }: {
  target: VisitTarget | null;
  /** The plan and rep the visit counts towards; '' and null when the restaurant is in no plan. */
  planId: string;
  rep: number | null;
  onClose: () => void;
  onSaved: (visit: VisitRow, redacted: boolean) => void;
}) {
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (target) {
      setForm({ ...EMPTY, visited_on: localToday() });
      setError('');
    }
  }, [target]);

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/visits', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ account_id: target.id, plan_id: planId, rep, ...form }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? 'Could not save the visit.');
      onSaved(j.visit as VisitRow, Boolean(j.redacted));
    } catch (err) {
      setError((err as Error).message === 'Failed to fetch' ? 'Could not reach the server. Try again.' : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <CModal visible={!!target} onClose={onClose} alignment="center" aria-labelledby="log-visit-title">
      <form onSubmit={submit}>
        <CModalHeader>
          <CModalTitle id="log-visit-title">Log visit{target ? `: ${target.name}` : ''}</CModalTitle>
        </CModalHeader>
        <CModalBody>
          {error && <CAlert color="danger" className="py-2" role="alert">{error}</CAlert>}
          <div className="mb-3">
            <CFormLabel htmlFor="visit-date">Date</CFormLabel>
            <CFormInput id="visit-date" type="date" required max={localToday()} value={form.visited_on} onChange={set('visited_on')} />
          </div>
          <div className="mb-3">
            <CFormLabel htmlFor="visit-outcome">Outcome</CFormLabel>
            <CFormSelect id="visit-outcome" value={form.outcome} onChange={set('outcome')}>
              {OUTCOMES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </CFormSelect>
          </div>
          <div className="mb-3">
            <CFormLabel htmlFor="visit-next">Next step</CFormLabel>
            <CFormInput id="visit-next" maxLength={200} placeholder="e.g. Demo with the owner on Friday at 4 pm" value={form.next_step} onChange={set('next_step')} />
          </div>
          <div className="mb-1">
            <CFormLabel htmlFor="visit-note">Note <span className="text-body-secondary">(optional)</span></CFormLabel>
            <CFormTextarea id="visit-note" rows={3} maxLength={500} value={form.note} onChange={set('note')} aria-describedby="visit-note-help" />
          </div>
          <div id="visit-note-help" className="form-text">Don’t type phone numbers: anything that looks like one is removed before saving.</div>
        </CModalBody>
        <CModalFooter>
          <CButton color="secondary" variant="ghost" onClick={onClose}>Cancel</CButton>
          <CButton type="submit" color="primary" disabled={busy}>{busy ? 'Saving…' : 'Save visit'}</CButton>
        </CModalFooter>
      </form>
    </CModal>
  );
}
